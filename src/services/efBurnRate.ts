import { prisma } from "../lib/prisma";
import { clamp, roundTo } from "./shared/math";
import {
    buildRecurringCommitments,
    isEssentialCategoryName,
    normalizeCommitmentKey,
    type CommitmentSourceTx,
    type RecurringCommitmentItem,
} from "./recurringCommitments";
import {
    DEFAULT_EXCLUDED_EF_CATEGORY_KEYS,
    getDefaultEfBurnConfig,
    getEfBurnConfig,
    getEfSubPrefs,
    getEfTxOverrides,
    normalizeCategoryKey,
    type EfBurnConfig,
    type EfSubscriptionPref,
    type EfTxOverride,
} from "./efOverrides";

export type EfExclusionReason =
    | "GOAL_LINKED"
    | "INVESTMENT"
    | "REFUNDABLE_DEPOSIT"
    | "ONE_TIME"
    | "SELF_TRANSFER"
    | "DUPLICATE"
    | "REFUND_NETTED"
    | "CATEGORY_EXCLUDED";

export type EfExcludedItemSummary = {
    reason: EfExclusionReason;
    label: string;
    totalAmount: number;
    count: number;
};

export type EfReviewCandidate = {
    txId: string;
    merchant: string;
    amount: number;
    category: string;
    timestamp: string;
    reasonCode: "LARGE_SPIKE" | "OVERLAPPING_RENT" | "POSSIBLE_DEPOSIT" | "PROBABLE_DUPLICATE";
    reasonLabel: string;
    suggestedAction: "EXCLUDE_ONE_TIME" | "EXCLUDE_DEPOSIT" | "EXCLUDE_SELF_TRANSFER" | "INCLUDE_VARIABLE" | "NOT_DUPLICATE";
};

export type EfBurnConfidence = {
    level: "HIGH" | "MEDIUM" | "LOW";
    score: number;
    historyMonths: number;
    fallbackUsed: boolean;
    reasons: string[];
};

export type EfRollingSliceSummary = {
    label: string;
    start: string;
    end: string;
    variableSpend: number;
    coveredDays: number;
    totalDays: number;
    includedInNormalization: boolean;
};

export type EfBurnBreakdown = {
    windowStart: string;
    windowEnd: string;
    recurringMonthlyCommitments: number;
    normalizedVariableMonthlyExpenses: number;
    normalizedBurnRate: number;
    essentialMonthlyBurnRate: number;
    actualMonthlySpendingReference: number;
    recurringItems: RecurringCommitmentItem[];
    variableCategoryBreakdown: Array<{ category: string; monthlyAverage: number }>;
    excludedSummary: EfExcludedItemSummary[];
    totalExcludedAmount: number;
    reviewCandidates: EfReviewCandidate[];
    rollingSlices: EfRollingSliceSummary[];
    confidence: EfBurnConfidence;
};

export type RollingSlice = {
    label: string;
    start: Date;
    end: Date;
    totalDays: number;
};

const CREDIT_NON_REFUND_TYPES = new Set([
    "CREDIT",
    "CREDITED",
    "SALARY",
    "INCOME",
    "BONUS",
    "PPF WITHDRAWAL",
    "EPF WITHDRAWAL",
]);

const SELF_TRANSFER_TYPES = new Set(["CREDIT CARD DEPOSIT", "SELF_TRANSFER"]);
const INVESTMENT_TYPES = new Set(["PPF DEPOSIT"]);
const INVESTMENT_CATEGORIES = new Set(["investment", "investments", "mutual fund", "mutual funds", "stocks", "sip", "nps"]);

const INVESTMENT_MERCHANT_REGEX =
    /\b(?:groww|zerodha|kite|coin|kuvera|indmoney|upstox|angel\s*one|cams|kfintech|mfutility|iccl|clearing\s*corp|nps|ppf|mutual\s*fund|sip)\b/i;
const SELF_TRANSFER_TEXT_REGEX =
    /\b(?:self\s*transfer|own\s*account|transfer\s*to\s*self|credit\s*card\s*bill|cc\s*bill|cred\s*pay|card\s*payment)\b/i;
const DEPOSIT_TEXT_REGEX =
    /\b(?:security\s*deposit|rental\s*deposit|caution\s*deposit|refundable\s*deposit|lease\s*deposit)\b/i;
const ONE_TIME_TEXT_REGEX =
    /\b(?:relocation|packers\s*and\s*movers|movers\s*and\s*packers|shifting\s*charges|brokerage\s*fee|one[-\s]?time)\b/i;

const DAY_MS = 24 * 60 * 60 * 1000;

export function shiftMonthsClamped(date: Date, deltaMonths: number): Date {
    const targetYear = date.getFullYear();
    const targetMonth = date.getMonth() + deltaMonths;
    const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
    return new Date(targetYear, targetMonth, Math.min(date.getDate(), lastDay), 0, 0, 0, 0);
}

/**
 * Builds `months` rolling 1-month slices ending at the end of `now`'s local calendar day.
 * Example on Dec 15: [Jun 16..Jul 16), [Jul 16..Aug 16), ..., [Nov 16..Dec 16) — includes
 * Dec 1..15 and drops Jun 1..15 so the calculation updates dynamically every single day without undercounting.
 */
export function buildRollingMonthSlices(now: Date = new Date(), months = 6): RollingSlice[] {
    const boundaries: Date[] = [];
    for (let i = months; i >= 1; i--) {
        const shifted = shiftMonthsClamped(now, -i);
        boundaries.push(new Date(shifted.getFullYear(), shifted.getMonth(), shifted.getDate() + 1, 0, 0, 0, 0));
    }
    boundaries.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0));

    const slices: RollingSlice[] = [];
    for (let i = 0; i < months; i++) {
        const start = boundaries[i];
        const end = boundaries[i + 1];
        const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS));
        const inclusiveEnd = new Date(end.getTime() - DAY_MS);
        const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
        slices.push({
            label: `${fmt(start)} – ${fmt(inclusiveEnd)}`,
            start,
            end,
            totalDays,
        });
    }
    return slices;
}

function median(values: number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function normalizeSliceTotals(values: number[]): number {
    if (!values.length) return 0;
    if (values.length <= 2) {
        return values.reduce((s, v) => s + v, 0) / values.length;
    }
    if (values.length <= 4) {
        return median(values);
    }
    // 5-6 months: trimmed mean dropping the single lowest and single highest slice
    const sorted = [...values].sort((a, b) => a - b);
    const trimmed = sorted.slice(1, -1);
    return trimmed.reduce((s, v) => s + v, 0) / trimmed.length;
}

export type EfTransactionInput = {
    id: string;
    amount: number;
    merchant: string;
    timestamp: Date | string;
    type?: string | null;
    transactionType?: string | null;
    goalId?: string | null;
    notes?: string | null;
    rawText?: string | null;
    source?: string | null;
    category?: { name?: string | null } | null;
};

export type EfReceivableInput = {
    id: string;
    name: string;
    principalAmount: number;
    setupDate?: Date | string | null;
    category: string;
};

export type EfBudgetInput = {
    monthlyLimit: number;
    category?: { name?: string | null } | null;
};

export function computeEfBurnFromData(params: {
    transactions: EfTransactionInput[];
    earliestTxDate: Date | null;
    subscriptions: Array<{
        id: string;
        merchant: string;
        amount: number;
        interval: string;
        nextCharge?: Date | string | null;
        active: boolean;
    }>;
    receivables: EfReceivableInput[];
    budgets: EfBudgetInput[];
    txOverrides: Record<string, EfTxOverride>;
    subPrefs: Record<string, EfSubscriptionPref>;
    burnConfig?: EfBurnConfig;
    profileMonthlyExpenses?: number | null;
    now?: Date;
}): EfBurnBreakdown {
    const now = params.now ?? new Date();
    const effectiveBurnConfig = params.burnConfig ?? getDefaultEfBurnConfig();
    const isCustomized = Boolean(effectiveBurnConfig.customized);
    const normalizedCatKeySet = new Set(effectiveBurnConfig.normalizedCategories.map(normalizeCategoryKey));
    const essentialCatKeySet = new Set(effectiveBurnConfig.essentialCategories.map(normalizeCategoryKey));
    const isCategoryNormalized = (categoryName: string): boolean => {
        const key = normalizeCategoryKey(categoryName || "Miscellaneous");
        if (isCustomized) return normalizedCatKeySet.has(key);
        // Default mode keeps any custom user category not in the default excluded list (investment/salary).
        return !DEFAULT_EXCLUDED_EF_CATEGORY_KEYS.has(key);
    };
    const isCategoryEssential = (categoryName: string): boolean => {
        const key = normalizeCategoryKey(categoryName || "Miscellaneous");
        if (isCustomized) return essentialCatKeySet.has(key);
        return isEssentialCategoryName(categoryName);
    };
    const refundsAllowedInNormalized = isCustomized ? normalizedCatKeySet.has("refund") : true;
    const refundsAllowedInEssential = isCustomized ? essentialCatKeySet.has("refund") : true;
    const slices = buildRollingMonthSlices(now, 6);
    const windowStart = slices[0].start;
    const windowEnd = slices[slices.length - 1].end;

    const excludedTotals: Record<EfExclusionReason, { label: string; totalAmount: number; count: number }> = {
        GOAL_LINKED: { label: "Goal-linked transactions", totalAmount: 0, count: 0 },
        INVESTMENT: { label: "Investment contributions", totalAmount: 0, count: 0 },
        REFUNDABLE_DEPOSIT: { label: "Refundable deposits", totalAmount: 0, count: 0 },
        ONE_TIME: { label: "Exceptional one-time expenses", totalAmount: 0, count: 0 },
        SELF_TRANSFER: { label: "Self-transfers & card bill payments", totalAmount: 0, count: 0 },
        DUPLICATE: { label: "Duplicate transactions collapsed", totalAmount: 0, count: 0 },
        REFUND_NETTED: { label: "Refunds & reversals netted", totalAmount: 0, count: 0 },
        CATEGORY_EXCLUDED: { label: "Excluded categories", totalAmount: 0, count: 0 },
    };

    const recordExclusion = (reason: EfExclusionReason, amount: number) => {
        excludedTotals[reason].totalAmount += Math.abs(amount);
        excludedTotals[reason].count += 1;
    };

    const reviewCandidates: EfReviewCandidate[] = [];
    const windowTxs = params.transactions
        .map((tx) => ({
            ...tx,
            ts: new Date(tx.timestamp),
            absAmount: Math.abs(tx.amount || 0),
            typeUpper: String(tx.transactionType || tx.type || "OTHER").trim().toUpperCase(),
            categoryName: (tx.category?.name || "Miscellaneous").trim() || "Miscellaneous",
            merchantKey: normalizeCommitmentKey(tx.merchant || "Unknown"),
            override: params.txOverrides[tx.id],
        }))
        .filter((tx) => tx.ts >= windowStart && tx.ts < windowEnd && tx.absAmount > 0)
        .sort((a, b) => a.ts.getTime() - b.ts.getTime());

    // Reference actual 90-day outflow (for comparison in breakdown only)
    const ninetyDaysAgo = new Date(windowEnd.getTime() - 90 * DAY_MS);
    const actual90dSum = windowTxs
        .filter((t) => {
            if (t.ts < ninetyDaysAgo) return false;
            const isRefund = t.typeUpper === "REFUND" || t.categoryName.toLowerCase() === "refund";
            return !CREDIT_NON_REFUND_TYPES.has(t.typeUpper) && !isRefund;
        })
        .reduce((s, t) => s + t.absAmount, 0);
    const actualMonthlySpendingReference = Math.round(actual90dSum / 3);

    // 1. Separate credits/refunds vs debits, and collapse non-manual duplicates within 2 minutes
    const refunds: typeof windowTxs = [];
    const debits: Array<(typeof windowTxs)[number] & { remainingAmount: number; essentialRemainingAmount: number }> = [];
    const recentSeenBySignature = new Map<string, { ts: number; source: string | null | undefined }>();

    for (const tx of windowTxs) {
        const isRefund = tx.typeUpper === "REFUND" || tx.categoryName.toLowerCase() === "refund";
        if (isRefund) {
            if (refundsAllowedInNormalized) {
                refunds.push(tx);
            } else {
                recordExclusion("CATEGORY_EXCLUDED", tx.absAmount);
            }
            continue;
        }
        if (CREDIT_NON_REFUND_TYPES.has(tx.typeUpper)) {
            continue;
        }

        const isManual = (tx.source || "").toLowerCase() === "manual";
        const dupSig = `${tx.merchantKey}|${tx.absAmount.toFixed(2)}|${tx.typeUpper}`;
        const prevSeen = recentSeenBySignature.get(dupSig);
        if (
            !isManual &&
            prevSeen &&
            tx.ts.getTime() - prevSeen.ts <= 2 * 60 * 1000 &&
            tx.override?.classification !== "NOT_DUPLICATE"
        ) {
            recordExclusion("DUPLICATE", tx.absAmount);
            reviewCandidates.push({
                txId: tx.id,
                merchant: tx.merchant,
                amount: tx.absAmount,
                category: tx.categoryName,
                timestamp: tx.ts.toISOString(),
                reasonCode: "PROBABLE_DUPLICATE",
                reasonLabel: "Duplicate charge detected within 2 minutes",
                suggestedAction: "NOT_DUPLICATE",
            });
            continue;
        }
        recentSeenBySignature.set(dupSig, { ts: tx.ts.getTime(), source: tx.source });
        debits.push({ ...tx, remainingAmount: tx.absAmount, essentialRemainingAmount: tx.absAmount });
    }

    // 2. Match refunds against debits within ±45 days (same merchant first, then unmatched slice refunds)
    const unmatchedRefundsBySlice = new Array<number>(slices.length).fill(0);
    for (const ref of refunds) {
        let remainingRefund = ref.absAmount;
        const candidates = debits
            .filter(
                (d) =>
                    d.remainingAmount > 0 &&
                    d.merchantKey === ref.merchantKey &&
                    Math.abs(d.ts.getTime() - ref.ts.getTime()) <= 45 * DAY_MS,
            )
            .sort((a, b) => Math.abs(a.ts.getTime() - ref.ts.getTime()) - Math.abs(b.ts.getTime() - ref.ts.getTime()));

        for (const deb of candidates) {
            if (remainingRefund <= 0) break;
            const applied = Math.min(deb.remainingAmount, remainingRefund);
            deb.remainingAmount = roundTo(deb.remainingAmount - applied, 2);
            if (refundsAllowedInEssential) {
                deb.essentialRemainingAmount = Math.max(0, roundTo(deb.essentialRemainingAmount - applied, 2));
            }
            remainingRefund = roundTo(remainingRefund - applied, 2);
            recordExclusion("REFUND_NETTED", applied);
        }

        if (remainingRefund > 0) {
            const sliceIdx = slices.findIndex((s) => ref.ts >= s.start && ref.ts < s.end);
            if (sliceIdx >= 0) {
                unmatchedRefundsBySlice[sliceIdx] += remainingRefund;
                recordExclusion("REFUND_NETTED", remainingRefund);
            }
        }
    }

    // 3. Deterministic Inclusion / Exclusion Pipeline
    const depositReceivables = params.receivables.filter(
        (r) => r.category === "SECURITY_DEPOSIT" || r.category === "REFUNDABLE_DEPOSIT",
    );

    const eligibleDebits: Array<{
        id: string;
        amount: number;
        essentialAmount: number;
        merchant: string;
        merchantKey: string;
        timestamp: Date;
        categoryName: string;
        efClassification: string | null;
        isEssential: boolean;
        essentialCategoryAllowed: boolean;
        notesAndRaw: string;
    }> = [];

    for (const tx of debits) {
        if (tx.remainingAmount <= 0 && tx.essentialRemainingAmount <= 0) continue;
        const ov = tx.override?.classification;
        const textBlob = `${tx.merchant} ${tx.notes || ""} ${tx.rawText || ""}`;
        const catKey = normalizeCategoryKey(tx.categoryName);
        const categoryNormalized = isCategoryNormalized(tx.categoryName);
        // Explicitly opted-in investment categories bypass the automatic investment filter.
        const optedInInvestmentCategory = isCustomized && INVESTMENT_CATEGORIES.has(catKey) && categoryNormalized;

        // Precedence 1: Explicit user override
        if (ov === "EXCLUDE_ONE_TIME") {
            recordExclusion("ONE_TIME", tx.remainingAmount);
            continue;
        }
        if (ov === "EXCLUDE_DEPOSIT") {
            recordExclusion("REFUNDABLE_DEPOSIT", tx.remainingAmount);
            continue;
        }
        if (ov === "EXCLUDE_INVESTMENT") {
            recordExclusion("INVESTMENT", tx.remainingAmount);
            continue;
        }
        if (ov === "EXCLUDE_SELF_TRANSFER") {
            recordExclusion("SELF_TRANSFER", tx.remainingAmount);
            continue;
        }

        const forcedInclude = ov === "INCLUDE_RECURRING" || ov === "INCLUDE_VARIABLE";

        // Precedence 2: Goal-linked exclusion
        if (tx.goalId) {
            recordExclusion("GOAL_LINKED", tx.remainingAmount);
            continue;
        }

        if (!forcedInclude) {
            // Precedence 3: Investment contributions (unless user opted this investment category in)
            if (
                !optedInInvestmentCategory &&
                (INVESTMENT_TYPES.has(tx.typeUpper) ||
                    INVESTMENT_CATEGORIES.has(catKey) ||
                    INVESTMENT_MERCHANT_REGEX.test(tx.merchant))
            ) {
                recordExclusion("INVESTMENT", tx.remainingAmount);
                continue;
            }

            // Precedence 4: Self-transfers & Credit Card bill payments (keep external Rent/Maid/Family transfers!)
            if (
                SELF_TRANSFER_TYPES.has(tx.typeUpper) ||
                (tx.typeUpper === "TRANSFER" && SELF_TRANSFER_TEXT_REGEX.test(textBlob))
            ) {
                recordExclusion("SELF_TRANSFER", tx.remainingAmount);
                continue;
            }

            // Precedence 5: Category exclusion configured by user
            if (!categoryNormalized) {
                recordExclusion("CATEGORY_EXCLUDED", tx.remainingAmount);
                continue;
            }

            // Precedence 6: Refundable deposits (matched ReceivableAsset OR explicit deposit metadata)
            const matchedReceivable = depositReceivables.some((rec) => {
                if (rec.principalAmount <= 0) return false;
                const amtDiffRatio = Math.abs(rec.principalAmount - tx.remainingAmount) / rec.principalAmount;
                if (amtDiffRatio > 0.02) return false;
                if (!rec.setupDate) return true;
                return Math.abs(new Date(rec.setupDate).getTime() - tx.ts.getTime()) <= 10 * DAY_MS;
            });
            if (matchedReceivable || DEPOSIT_TEXT_REGEX.test(textBlob)) {
                recordExclusion("REFUNDABLE_DEPOSIT", tx.remainingAmount);
                continue;
            }

            // Precedence 7: Explicit one-time relocation / non-recurring metadata
            if (ONE_TIME_TEXT_REGEX.test(`${tx.notes || ""} ${tx.rawText || ""}`)) {
                recordExclusion("ONE_TIME", tx.remainingAmount);
                continue;
            }
        }

        const isEssential = tx.override?.isEssential ?? isCategoryEssential(tx.categoryName);
        eligibleDebits.push({
            id: tx.id,
            amount: tx.remainingAmount,
            essentialAmount: tx.essentialRemainingAmount,
            merchant: tx.merchant,
            merchantKey: tx.merchantKey,
            timestamp: tx.ts,
            categoryName: tx.categoryName,
            efClassification: ov ?? null,
            isEssential,
            essentialCategoryAllowed: isEssential,
            notesAndRaw: textBlob,
        });
    }

    // 4. Separate Recurring Commitments vs Variable Expenses (zero double counting)
    const commitmentSourceTxs: CommitmentSourceTx[] = eligibleDebits
        .filter((t) => t.amount > 0)
        .map((t) => ({
            id: t.id,
            amount: t.amount,
            merchant: t.merchant,
            timestamp: t.timestamp,
            categoryName: t.categoryName,
            efClassification: t.efClassification,
            essentialCategoryAllowed: t.essentialCategoryAllowed,
        }));

    const { commitments, matchedTxIds, supersededCommitments } = buildRecurringCommitments({
        transactions: commitmentSourceTxs,
        subscriptions: params.subscriptions,
        subPrefs: params.subPrefs,
        normalizedSubscriptionCategoryAllowed: isCategoryNormalized("Subscription"),
        essentialSubscriptionCategoryAllowed: isCategoryEssential("Subscription"),
        isEssentialCategory: isCategoryEssential,
        now,
    });

    // Surface superseded/overlapping rent transactions for transparency
    for (const sup of supersededCommitments) {
        const latestId = sup.matchedTxIds[0];
        const txMatch = eligibleDebits.find((t) => t.id === latestId);
        if (txMatch && (now.getTime() - txMatch.timestamp.getTime()) <= 45 * DAY_MS) {
            reviewCandidates.push({
                txId: txMatch.id,
                merchant: txMatch.merchant,
                amount: txMatch.amount,
                category: txMatch.categoryName,
                timestamp: txMatch.timestamp.toISOString(),
                reasonCode: "OVERLAPPING_RENT",
                reasonLabel: "Previous rent superseded by newer rent payment",
                suggestedAction: "EXCLUDE_ONE_TIME",
            });
        }
    }

    const recurringMonthlyExact = commitments.reduce((sum, c) => sum + c.monthlyEquivalent, 0);
    const essentialRecurringExact = commitments
        .filter((c) => c.isEssential)
        .reduce((sum, c) => sum + c.monthlyEquivalent, 0);

    const variableTxs = eligibleDebits.filter(
        (t) => !matchedTxIds.has(t.id) && t.efClassification !== "INCLUDE_RECURRING",
    );

    // Flag unreviewed statistical spikes in variable expenses (NEVER auto-excluded by amount alone!)
    const categoryAmounts = new Map<string, number[]>();
    for (const tx of variableTxs) {
        const list = categoryAmounts.get(tx.categoryName) ?? [];
        list.push(tx.amount);
        categoryAmounts.set(tx.categoryName, list);
    }
    for (const tx of variableTxs) {
        if (tx.efClassification === "INCLUDE_VARIABLE") continue;
        const catVals = categoryAmounts.get(tx.categoryName) ?? [];
        const catMed = median(catVals);
        const isSecondRent =
            tx.categoryName.toLowerCase() === "rent" &&
            commitments.some((c) => c.category.toLowerCase() === "rent" && c.merchantKey !== tx.merchantKey);

        if (isSecondRent) {
            reviewCandidates.push({
                txId: tx.id,
                merchant: tx.merchant,
                amount: tx.amount,
                category: tx.categoryName,
                timestamp: tx.timestamp.toISOString(),
                reasonCode: "OVERLAPPING_RENT",
                reasonLabel: "Additional rent payment alongside active rent commitment",
                suggestedAction: "EXCLUDE_ONE_TIME",
            });
        } else if (tx.amount >= Math.max(15000, catMed * 3.5) && catVals.length >= 3) {
            reviewCandidates.push({
                txId: tx.id,
                merchant: tx.merchant,
                amount: tx.amount,
                category: tx.categoryName,
                timestamp: tx.timestamp.toISOString(),
                reasonCode: "LARGE_SPIKE",
                reasonLabel: `Unusually large ${tx.categoryName} expense (${Math.round(tx.amount / Math.max(1, catMed))}x category median)`,
                suggestedAction: "EXCLUDE_ONE_TIME",
            });
        }
    }

    // 5. Bucket Variable Expenses into the 6 Rolling Slices
    const effectiveEarliest = params.earliestTxDate
        ? new Date(params.earliestTxDate)
        : windowTxs.length > 0
            ? windowTxs[0].ts
            : null;
    const historyDays = effectiveEarliest
        ? Math.max(1, Math.round((windowEnd.getTime() - effectiveEarliest.getTime()) / DAY_MS))
        : 0;

    const sliceVarTotals = new Array<number>(slices.length).fill(0);
    const sliceEssentialVarTotals = new Array<number>(slices.length).fill(0);
    const sliceCategoryTotals = slices.map(() => new Map<string, number>());

    for (const tx of variableTxs) {
        const idx = slices.findIndex((s) => tx.timestamp >= s.start && tx.timestamp < s.end);
        if (idx < 0) continue;
        sliceVarTotals[idx] += tx.amount;
        if (tx.isEssential) {
            sliceEssentialVarTotals[idx] += tx.essentialAmount;
        }
        const catMap = sliceCategoryTotals[idx];
        catMap.set(tx.categoryName, (catMap.get(tx.categoryName) ?? 0) + tx.amount);
    }

    // Apply unmatched refunds per slice (floored at 0)
    for (let i = 0; i < slices.length; i++) {
        if (unmatchedRefundsBySlice[i] > 0) {
            sliceVarTotals[i] = Math.max(0, sliceVarTotals[i] - unmatchedRefundsBySlice[i]);
            if (refundsAllowedInEssential) {
                sliceEssentialVarTotals[i] = Math.max(0, sliceEssentialVarTotals[i] - unmatchedRefundsBySlice[i]);
            }
        }
    }

    const rollingSlices: EfRollingSliceSummary[] = [];
    const normalizedSliceValues: number[] = [];
    const essentialSliceValues: number[] = [];
    const coveredSliceIndices: number[] = [];

    for (let i = 0; i < slices.length; i++) {
        const s = slices[i];
        let coveredDays = 0;
        if (effectiveEarliest && effectiveEarliest < s.end) {
            const covStart = effectiveEarliest > s.start ? effectiveEarliest : s.start;
            coveredDays = Math.max(0, Math.round((s.end.getTime() - covStart.getTime()) / DAY_MS));
        }
        const coverageRatio = coveredDays / s.totalDays;
        const included = historyDays >= 15 && coverageRatio >= 0.7;
        if (included) {
            const scale = coverageRatio < 1 ? 1 / coverageRatio : 1;
            normalizedSliceValues.push(sliceVarTotals[i] * scale);
            essentialSliceValues.push(sliceEssentialVarTotals[i] * scale);
            coveredSliceIndices.push(i);
        }
        rollingSlices.push({
            label: s.label,
            start: s.start.toISOString(),
            end: s.end.toISOString(),
            variableSpend: Math.round(sliceVarTotals[i]),
            coveredDays,
            totalDays: s.totalDays,
            includedInNormalization: included,
        });
    }

    let fallbackUsed = false;
    let normalizedVariableExact = 0;
    let essentialVariableExact = 0;
    const rawVarSum = sliceVarTotals.reduce((a, b) => a + b, 0);
    const rawEssVarSum = sliceEssentialVarTotals.reduce((a, b) => a + b, 0);

    if (historyDays >= 15 && normalizedSliceValues.length > 0) {
        normalizedVariableExact = normalizeSliceTotals(normalizedSliceValues);
        essentialVariableExact = normalizeSliceTotals(essentialSliceValues);
    } else if (historyDays >= 15 && variableTxs.length > 0) {
        // 15..20 days of history -> pro-rate total variable spend to 1 month
        normalizedVariableExact = (rawVarSum / historyDays) * 30.4375;
        essentialVariableExact = (rawEssVarSum / historyDays) * 30.4375;
    } else {
        // Cold-start fallback (< 15 days of history)
        fallbackUsed = true;
        const nonInvBudgets = params.budgets
            .filter((b) => isCategoryNormalized((b.category?.name || "Miscellaneous").trim()))
            .reduce((s, b) => s + Math.max(0, b.monthlyLimit || 0), 0);
        const profileExp = Math.max(0, params.profileMonthlyExpenses ?? 0);
        const baseFallback = profileExp > 0 ? profileExp : nonInvBudgets;
        if (baseFallback > 0) {
            normalizedVariableExact = Math.max(0, baseFallback - recurringMonthlyExact);
            essentialVariableExact = Math.round(normalizedVariableExact * 0.65);
        } else {
            normalizedVariableExact = rawVarSum;
            essentialVariableExact = rawEssVarSum;
        }
    }

    // Category breakdown across included variable slices (or scaled partial window)
    const variableCatMap = new Map<string, number>();
    if (coveredSliceIndices.length > 0) {
        const activeSliceCount = coveredSliceIndices.length;
        for (const idx of coveredSliceIndices) {
            for (const [cat, amt] of sliceCategoryTotals[idx].entries()) {
                variableCatMap.set(cat, (variableCatMap.get(cat) ?? 0) + amt / activeSliceCount);
            }
        }
    } else if (historyDays >= 15 && variableTxs.length > 0) {
        const scale = 30.4375 / historyDays;
        for (const tx of variableTxs) {
            variableCatMap.set(tx.categoryName, (variableCatMap.get(tx.categoryName) ?? 0) + tx.amount * scale);
        }
    } else {
        for (const tx of variableTxs) {
            variableCatMap.set(tx.categoryName, (variableCatMap.get(tx.categoryName) ?? 0) + tx.amount);
        }
    }
    const variableCategoryBreakdown = Array.from(variableCatMap.entries())
        .map(([category, monthlyAverage]) => ({ category, monthlyAverage: Math.round(monthlyAverage) }))
        .sort((a, b) => b.monthlyAverage - a.monthlyAverage);

    const recurringMonthlyCommitments = Math.round(recurringMonthlyExact);
    const normalizedVariableMonthlyExpenses = Math.round(normalizedVariableExact);
    const normalizedBurnRate = Math.round(recurringMonthlyExact + normalizedVariableExact);
    const essentialMonthlyBurnRate = Math.round(essentialRecurringExact + essentialVariableExact);

    // 6. Confidence Scoring
    const historyMonths = roundTo(Math.min(6, historyDays / 30.4375), 1);
    const miscSpend = variableCatMap.get("Miscellaneous") ?? 0;
    const totalVarAvg = Array.from(variableCatMap.values()).reduce((s, v) => s + v, 0);
    const miscShare = totalVarAvg > 0 ? miscSpend / totalVarAvg : 0;

    let score = 0;
    score += Math.round(clamp(historyMonths / 6, 0, 1) * 45);
    score += Math.round(clamp(1 - miscShare, 0, 1) * 25);
    score += commitments.length > 0 ? 20 : (fallbackUsed ? 0 : 12);
    score += Math.max(0, 10 - reviewCandidates.length * 3);
    if (fallbackUsed) score = Math.min(score, 35);
    score = clamp(score, 0, 100);

    const confidenceReasons: string[] = [];
    if (fallbackUsed) {
        confidenceReasons.push("Insufficient transaction history (< 15 days); using profile/budget fallback.");
    } else if (coveredSliceIndices.length < 3) {
        confidenceReasons.push(`Based on ${coveredSliceIndices.length} month(s) of rolling transaction history.`);
    } else {
        confidenceReasons.push(`Based on ${coveredSliceIndices.length} rolling months including the current month.`);
    }
    if (miscShare > 0.35) {
        confidenceReasons.push("Over 35% of variable spending is uncategorized (Miscellaneous).");
    }
    if (reviewCandidates.length > 0) {
        confidenceReasons.push(`${reviewCandidates.length} transaction(s) flagged for optional review.`);
    }

    const level: EfBurnConfidence["level"] =
        fallbackUsed || coveredSliceIndices.length < 2 ? (historyDays >= 15 ? "MEDIUM" : "LOW") :
        coveredSliceIndices.length >= 3 && score >= 70 ? "HIGH" : "MEDIUM";

    const excludedSummary = Object.entries(excludedTotals)
        .filter(([, item]) => item.count > 0)
        .map(([reason, item]) => ({
            reason: reason as EfExclusionReason,
            label: item.label,
            totalAmount: Math.round(item.totalAmount),
            count: item.count,
        }))
        .sort((a, b) => b.totalAmount - a.totalAmount);

    const totalExcludedAmount = excludedSummary.reduce((s, e) => s + e.totalAmount, 0);

    return {
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
        recurringMonthlyCommitments,
        normalizedVariableMonthlyExpenses,
        normalizedBurnRate,
        essentialMonthlyBurnRate,
        actualMonthlySpendingReference,
        recurringItems: commitments,
        variableCategoryBreakdown,
        excludedSummary,
        totalExcludedAmount,
        reviewCandidates: reviewCandidates.slice(0, 15),
        rollingSlices,
        confidence: {
            level,
            score,
            historyMonths,
            fallbackUsed,
            reasons: confidenceReasons,
        },
    };
}

export async function calculateEmergencyFundBurnRate(options?: {
    now?: Date;
    profileMonthlyExpenses?: number | null;
    burnConfig?: EfBurnConfig;
}): Promise<EfBurnBreakdown> {
    const now = options?.now ?? new Date();
    const slices = buildRollingMonthSlices(now, 6);
    const windowStart = slices[0].start;
    const windowEnd = slices[slices.length - 1].end;

    const safeFindMany = async <T>(fn: () => Promise<T[]>): Promise<T[]> => {
        try {
            const res = await fn();
            return Array.isArray(res) ? res : [];
        } catch {
            return [];
        }
    };

    const safeFindFirst = async <T>(fn: () => Promise<T | null>): Promise<T | null> => {
        try {
            return (await fn()) ?? null;
        } catch {
            return null;
        }
    };

    const [transactions, earliestTx, subscriptions, receivables, budgets, txOverrides, subPrefs, burnConfig, profile] = await Promise.all([
        safeFindMany(() =>
            prisma.transaction.findMany({
                where: { timestamp: { gte: windowStart, lt: windowEnd } },
                select: {
                    id: true,
                    amount: true,
                    merchant: true,
                    timestamp: true,
                    type: true,
                    transactionType: true,
                    goalId: true,
                    notes: true,
                    rawText: true,
                    source: true,
                    category: { select: { name: true } },
                },
                orderBy: { timestamp: "asc" },
            }),
        ),
        safeFindFirst(() =>
            prisma.transaction.findFirst({
                orderBy: { timestamp: "asc" },
                select: { timestamp: true },
            }),
        ),
        safeFindMany(() =>
            prisma.subscription.findMany({
                select: {
                    id: true,
                    merchant: true,
                    amount: true,
                    interval: true,
                    nextCharge: true,
                    active: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.receivableAsset.findMany({
                select: {
                    id: true,
                    name: true,
                    principalAmount: true,
                    setupDate: true,
                    category: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.categoryBudget.findMany({
                select: {
                    monthlyLimit: true,
                    category: { select: { name: true } },
                },
            }),
        ),
        getEfTxOverrides(),
        getEfSubPrefs(),
        options?.burnConfig ? Promise.resolve(options.burnConfig) : getEfBurnConfig(),
        options?.profileMonthlyExpenses !== undefined
            ? Promise.resolve({ monthlyExpenses: options.profileMonthlyExpenses })
            : safeFindFirst(() => prisma.financialProfile.findFirst({ select: { monthlyExpenses: true } })),
    ]);

    return computeEfBurnFromData({
        transactions,
        earliestTxDate: earliestTx?.timestamp ? new Date(earliestTx.timestamp) : null,
        subscriptions,
        receivables,
        budgets,
        txOverrides,
        subPrefs,
        burnConfig,
        profileMonthlyExpenses: options?.profileMonthlyExpenses ?? profile?.monthlyExpenses ?? 0,
        now,
    });
}

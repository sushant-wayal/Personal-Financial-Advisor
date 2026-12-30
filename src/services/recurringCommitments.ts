import { transactionParserUtils } from "./transactionParser";
import type { EfSubscriptionPref } from "./efOverrides";

export type RecurringInterval = "weekly" | "biweekly" | "monthly" | "quarterly" | "annual";

export type CommitmentSourceTx = {
    id: string;
    amount: number;
    merchant: string;
    timestamp: Date | string;
    categoryName: string;
    efClassification?: string | null;
    essentialCategoryAllowed?: boolean;
};

export type PersistedSubscriptionInput = {
    id: string;
    merchant: string;
    amount: number;
    interval: string;
    nextCharge?: Date | string | null;
    active: boolean;
};

export type RecurringCommitmentItem = {
    id: string;
    merchant: string;
    merchantKey: string;
    category: string;
    interval: RecurringInterval;
    amount: number;
    monthlyEquivalent: number;
    isEssential: boolean;
    source: "confirmed" | "detected" | "manual_tx";
    amountPolicy: "LATEST" | "MEDIAN" | "CONFIGURED";
    occurrenceCount: number;
    lastSeen: string;
    matchedTxIds: string[];
    subscriptionId?: string;
    superseded?: boolean;
};

export const FIXED_COMMITMENT_CATEGORIES = new Set([
    "rent",
    "family support",
    "maid",
    "subscription",
    "insurance",
    "education",
]);

export const HIGH_CONFIDENCE_RECURRING_CATEGORIES = new Set([
    "rent",
    "family support",
    "maid",
    "subscription",
    "bills",
    "insurance",
    "education",
]);

export const VARIABLE_ONLY_CATEGORIES = new Set([
    "food",
    "groceries",
    "shopping",
    "transport",
    "entertainment",
    "travel",
    "healthcare",
]);

export const ESSENTIAL_CATEGORIES = new Set([
    "rent",
    "family support",
    "maid",
    "groceries",
    "bills",
    "healthcare",
    "insurance",
    "education",
]);

export function normalizeInterval(interval?: string | null): RecurringInterval {
    const raw = (interval || "monthly").trim().toLowerCase();
    if (raw === "weekly" || raw === "week") return "weekly";
    if (raw === "biweekly" || raw === "fortnightly") return "biweekly";
    if (raw === "quarterly" || raw === "quarter") return "quarterly";
    if (raw === "annual" || raw === "yearly" || raw === "year") return "annual";
    return "monthly";
}

export function intervalToDays(interval: RecurringInterval): number {
    switch (interval) {
        case "weekly":
            return 7;
        case "biweekly":
            return 14;
        case "quarterly":
            return 91.3125;
        case "annual":
            return 365.25;
        case "monthly":
        default:
            return 30.4375;
    }
}

export function toMonthlyEquivalent(amount: number, interval: RecurringInterval): number {
    const clean = Math.abs(amount || 0);
    if (!Number.isFinite(clean) || clean <= 0) return 0;
    switch (interval) {
        case "weekly":
            return (clean * 52) / 12;
        case "biweekly":
            return (clean * 26) / 12;
        case "quarterly":
            return clean / 3;
        case "annual":
            return clean / 12;
        case "monthly":
        default:
            return clean;
    }
}

export function normalizeCommitmentKey(merchant: string): string {
    return transactionParserUtils.keyFor(merchant || "unknown") || "unknown";
}

export function isEssentialCategoryName(categoryName: string): boolean {
    return ESSENTIAL_CATEGORIES.has(categoryName.trim().toLowerCase());
}

function median(values: number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function coefficientOfVariation(values: number[]): number {
    if (values.length <= 1) return 0;
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    if (mean <= 0) return 1;
    const variance = values.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / values.length;
    return Math.sqrt(variance) / mean;
}

function inferIntervalFromGap(medianGapDays: number): RecurringInterval | null {
    if (medianGapDays >= 5 && medianGapDays <= 9) return "weekly";
    if (medianGapDays >= 11.5 && medianGapDays <= 16.5) return "biweekly";
    if (medianGapDays >= 24 && medianGapDays <= 36) return "monthly";
    if (medianGapDays >= 80 && medianGapDays <= 102) return "quarterly";
    if (medianGapDays >= 350 && medianGapDays <= 380) return "annual";
    return null;
}

function hasStableOrStepChangedAmounts(amountsNewestFirst: number[], isFixedCat: boolean): boolean {
    if (amountsNewestFirst.length <= 1) return true;
    const cv = coefficientOfVariation(amountsNewestFirst);
    if (cv <= (isFixedCat ? 0.35 : 0.22)) return true;

    // Allow a single clean step-change (e.g. rent increase from 18k to 20k) when prior occurrences were stable.
    if (amountsNewestFirst.length >= 3) {
        const withoutLatest = amountsNewestFirst.slice(1);
        if (coefficientOfVariation(withoutLatest) <= 0.15) return true;
        if (amountsNewestFirst.length >= 4) {
            const latestTwo = amountsNewestFirst.slice(0, 2);
            const older = amountsNewestFirst.slice(2);
            if (coefficientOfVariation(latestTwo) <= 0.05 && coefficientOfVariation(older) <= 0.15) {
                return true;
            }
        }
    }
    return false;
}

export function resolveCommitmentAmount(
    amountsNewestFirst: number[],
    policy: "LATEST" | "MEDIAN",
    isFixedCategory: boolean,
): number {
    if (!amountsNewestFirst.length) return 0;
    if (amountsNewestFirst.length === 1) return amountsNewestFirst[0];
    if (policy === "LATEST" || isFixedCategory) {
        const latest = amountsNewestFirst[0];
        const prev = amountsNewestFirst[1];
        const relDiff = Math.abs(latest - prev) / Math.max(1, prev);
        // For fixed commitments, adopt step-changes immediately; if jitter is <= 3%, median of recent 3 is also fine.
        if (relDiff > 0.03) return latest;
        return latest;
    }
    return median(amountsNewestFirst.slice(0, 3));
}

function localDayKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function buildRecurringCommitments(params: {
    transactions: CommitmentSourceTx[];
    subscriptions: PersistedSubscriptionInput[];
    subPrefs: Record<string, EfSubscriptionPref>;
    normalizedSubscriptionCategoryAllowed?: boolean;
    essentialSubscriptionCategoryAllowed?: boolean;
    isEssentialCategory?: (categoryName: string) => boolean;
    now: Date;
}): {
    commitments: RecurringCommitmentItem[];
    matchedTxIds: Set<string>;
    supersededCommitments: RecurringCommitmentItem[];
} {
    const {
        transactions,
        subscriptions,
        subPrefs,
        normalizedSubscriptionCategoryAllowed = true,
        essentialSubscriptionCategoryAllowed = true,
        isEssentialCategory = isEssentialCategoryName,
        now,
    } = params;
    const matchedTxIds = new Set<string>();
    const commitments: RecurringCommitmentItem[] = [];
    const subByMerchantKey = new Map<string, PersistedSubscriptionInput>();

    // 1. Index persisted subscriptions (confirmed/paused)
    for (const sub of subscriptions) {
        const key = normalizeCommitmentKey(sub.merchant);
        if (!key || key === "unknown") continue;
        subByMerchantKey.set(key, sub);
    }

    // Group transactions by normalized merchant key
    const txsByMerchant = new Map<string, CommitmentSourceTx[]>();
    for (const tx of transactions) {
        const key = normalizeCommitmentKey(tx.merchant);
        if (!key || key === "unknown") continue;
        const list = txsByMerchant.get(key) ?? [];
        list.push(tx);
        txsByMerchant.set(key, list);
    }

    // 2. Process confirmed active subscriptions included in EF
    const handledKeys = new Set<string>();
    for (const sub of subscriptions) {
        const key = normalizeCommitmentKey(sub.merchant);
        if (!key || key === "unknown") continue;
        const pref = subPrefs[sub.id];
        const includeInEf = pref?.includeInEf ?? true;

        const merchantTxs = txsByMerchant.get(key) ?? [];
        if (!sub.active || !includeInEf || !normalizedSubscriptionCategoryAllowed) {
            // If explicitly paused, excluded from EF, or Subscription category is disabled, mark handled so detector doesn't re-add it.
            handledKeys.add(key);
            continue;
        }

        handledKeys.add(key);
        const interval = normalizeInterval(sub.interval);
        const sortedTxs = [...merchantTxs].sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        );
        const primaryCat =
            sortedTxs[0]?.categoryName ||
            (/\brent\b/i.test(sub.merchant) ? "Rent" : "Subscription");
        const subEssentialAllowed = sortedTxs.length > 0
            ? (sortedTxs[0].essentialCategoryAllowed ?? isEssentialCategory(primaryCat))
            : (primaryCat.toLowerCase() === "rent" ? isEssentialCategory("Rent") : essentialSubscriptionCategoryAllowed);
        const isEssential = pref?.isEssential ?? subEssentialAllowed;

        for (const tx of sortedTxs) {
            matchedTxIds.add(tx.id);
        }

        const amount = Math.abs(sub.amount || 0);
        commitments.push({
            id: `sub:${sub.id}`,
            subscriptionId: sub.id,
            merchant: sub.merchant,
            merchantKey: key,
            category: primaryCat,
            interval,
            amount,
            monthlyEquivalent: toMonthlyEquivalent(amount, interval),
            isEssential,
            source: "confirmed",
            amountPolicy: "CONFIGURED",
            occurrenceCount: sortedTxs.length,
            lastSeen: sortedTxs[0] ? new Date(sortedTxs[0].timestamp).toISOString() : now.toISOString(),
            matchedTxIds: sortedTxs.map((t) => t.id),
        });
    }

    // 3. Auto-detect recurring patterns (and explicit INCLUDE_RECURRING overrides) from transactions
    for (const [key, merchantTxs] of txsByMerchant.entries()) {
        if (handledKeys.has(key)) continue;

        const sortedDesc = [...merchantTxs].sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        );

        const explicitRecurring = sortedDesc.some((t) => t.efClassification === "INCLUDE_RECURRING");

        // Collapse same-day split transfers (e.g. UPI per-tx limit split into 2 transactions on same day)
        const dailyBuckets = new Map<string, { timestamp: Date; amount: number; categoryName: string; txIds: string[] }>();
        for (const tx of sortedDesc) {
            const dt = new Date(tx.timestamp);
            const dayKey = localDayKey(dt);
            const existing = dailyBuckets.get(dayKey);
            if (existing) {
                existing.amount += Math.abs(tx.amount || 0);
                existing.txIds.push(tx.id);
            } else {
                dailyBuckets.set(dayKey, {
                    timestamp: dt,
                    amount: Math.abs(tx.amount || 0),
                    categoryName: tx.categoryName,
                    txIds: [tx.id],
                });
            }
        }

        const occurrencesDesc = Array.from(dailyBuckets.values()).sort(
            (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
        );
        const primaryCat = sortedDesc[0]?.categoryName || "Miscellaneous";
        const catLower = primaryCat.toLowerCase();
        const isFixedCat = FIXED_COMMITMENT_CATEGORIES.has(catLower);
        const isHighConfCat = HIGH_CONFIDENCE_RECURRING_CATEGORIES.has(catLower);

        if (!explicitRecurring && VARIABLE_ONLY_CATEGORIES.has(catLower)) {
            continue;
        }

        if (occurrencesDesc.length < 2 && !explicitRecurring) continue;

        const gaps: number[] = [];
        for (let i = 0; i < occurrencesDesc.length - 1; i++) {
            const diffDays =
                (occurrencesDesc[i].timestamp.getTime() - occurrencesDesc[i + 1].timestamp.getTime()) /
                (1000 * 60 * 60 * 24);
            if (diffDays >= 2) gaps.push(diffDays);
        }

        let detectedInterval: RecurringInterval | null = null;
        if (gaps.length > 0) {
            detectedInterval = inferIntervalFromGap(median(gaps));
        }

        if (!detectedInterval && explicitRecurring) {
            detectedInterval = "monthly";
        }
        if (!detectedInterval) continue;

        const minOccurrences =
            explicitRecurring ? 1 :
            detectedInterval === "weekly" ? 4 :
            detectedInterval === "biweekly" ? 3 :
            detectedInterval === "monthly" ? (isHighConfCat ? 2 : 3) :
            2;

        if (occurrencesDesc.length < minOccurrences) continue;

        const expectedDays = intervalToDays(detectedInterval);
        const daysSinceLast = (now.getTime() - occurrencesDesc[0].timestamp.getTime()) / (1000 * 60 * 60 * 24);

        // Must still be active (haven't stopped paying e.g. old rent or old subscription)
        if (!explicitRecurring && daysSinceLast > expectedDays * 1.75) continue;

        const amountsDesc = occurrencesDesc.map((o) => o.amount);
        if (!explicitRecurring && !hasStableOrStepChangedAmounts(amountsDesc, isFixedCat)) continue;

        const policy: "LATEST" | "MEDIAN" = isFixedCat ? "LATEST" : "MEDIAN";
        const effectiveAmount = resolveCommitmentAmount(amountsDesc, policy, isFixedCat);

        for (const tx of sortedDesc) {
            matchedTxIds.add(tx.id);
        }

        const isEssential = sortedDesc[0]?.essentialCategoryAllowed ?? (isEssentialCategory(primaryCat) || isFixedCat);
        commitments.push({
            id: `det:${key}`,
            merchant: sortedDesc[0].merchant,
            merchantKey: key,
            category: primaryCat,
            interval: detectedInterval,
            amount: effectiveAmount,
            monthlyEquivalent: toMonthlyEquivalent(effectiveAmount, detectedInterval),
            isEssential,
            source: explicitRecurring ? "manual_tx" : "detected",
            amountPolicy: policy,
            occurrenceCount: occurrencesDesc.length,
            lastSeen: occurrencesDesc[0].timestamp.toISOString(),
            matchedTxIds: sortedDesc.map((t) => t.id),
        });
    }

    // 4. Resolve overlapping Rent commitments (if user confirmed/renamed rent or moved flats recently)
    const rentCommitments = commitments
        .filter((c) => c.category.toLowerCase() === "rent")
        .sort((a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime());

    const supersededKeys = new Set<string>();
    const supersededCommitments: RecurringCommitmentItem[] = [];
    if (rentCommitments.length > 1) {
        const hasConfirmedOrManualRent = rentCommitments.some((c) => c.source !== "detected");
        if (hasConfirmedOrManualRent) {
            for (const rent of rentCommitments) {
                if (rent.source === "detected") {
                    supersededKeys.add(rent.id);
                    supersededCommitments.push({ ...rent, superseded: true });
                }
            }
        } else {
            const newestRent = rentCommitments[0];
            const newestTime = new Date(newestRent.lastSeen).getTime();
            for (let i = 1; i < rentCommitments.length; i++) {
                const older = rentCommitments[i];
                const olderTime = new Date(older.lastSeen).getTime();
                // If newer rent was paid at least 10 days after older rent (different landlord transition), retire older rent
                if (newestTime - olderTime >= 10 * 24 * 60 * 60 * 1000) {
                    supersededKeys.add(older.id);
                    supersededCommitments.push({ ...older, superseded: true });
                }
            }
        }
    }

    const activeCommitments = commitments
        .filter((c) => !supersededKeys.has(c.id))
        .sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent);

    // Prevent historical/renamed Rent transactions (e.g. old PG rent) from leaking into variable burn alongside an active Rent commitment.
    const activeRentCommitments = activeCommitments.filter((c) => c.category.toLowerCase() === "rent");
    if (activeRentCommitments.length > 0) {
        const activeRentMatchedIds = new Set(activeRentCommitments.flatMap((c) => c.matchedTxIds));
        const activeRentTimestamps = transactions
            .filter((t) => activeRentMatchedIds.has(t.id))
            .map((t) => new Date(t.timestamp).getTime());
        const activeRentStartMs = activeRentTimestamps.length > 0 ? Math.min(...activeRentTimestamps) : null;

        for (const tx of transactions) {
            if (tx.categoryName.toLowerCase() !== "rent") continue;
            // Historical rent strictly before the active lease started is superseded even if previously marked "Keep Normal" (INCLUDE_VARIABLE).
            const isHistoricalBeforeActive =
                activeRentStartMs !== null && new Date(tx.timestamp).getTime() < activeRentStartMs;
            if (tx.efClassification !== "INCLUDE_VARIABLE" || isHistoricalBeforeActive) {
                matchedTxIds.add(tx.id);
            }
        }
    }

    return {
        commitments: activeCommitments,
        matchedTxIds,
        supersededCommitments,
    };
}

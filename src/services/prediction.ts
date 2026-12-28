import { prisma } from "../lib/prisma";
import { getEnhancedProfile, isInternalTransfer } from "./analytics";
import { getTransactionImpact } from "./balance";
import { calculateEmergencyFundBurnRate } from "./efBurnRate";
import {
    buildRecurringCommitments,
    normalizeCommitmentKey,
    normalizeInterval,
    toMonthlyEquivalent,
    type CommitmentSourceTx,
    type RecurringInterval,
} from "./recurringCommitments";
import { clamp, roundTo } from "./shared/math";

const IST_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const INVESTMENT_TYPES = new Set(["PPF DEPOSIT", "BROKER DEPOSIT"]);
const INVESTMENT_CATEGORIES = new Set(["investment", "investments", "mutual fund", "mutual funds", "stocks", "sip", "nps"]);
const INVESTMENT_MERCHANT_REGEX =
    /\b(?:groww|zerodha|kite|coin|kuvera|indmoney|upstox|angel\s*one|cams|kfintech|mfutility|iccl|clearing\s*corp|nps|ppf|mutual\s*fund|sip)\b/i;

const LIABILITY_KEYWORD_REGEX =
    /\b(?:emi|loan|bnpl|lazypay|lazy\s*pay|simpl|amazon\s*pay\s*later|flipkart\s*pay\s*later|zestmoney|slice|recurring\s*deposit|rd\s*deposit|credit\s*card|cc\s*bill|cred\s*pay|card\s*payment)\b/i;

export type ForecastScheduledItemType =
    | "loan_emi"
    | "credit_card"
    | "bnpl"
    | "borrowed"
    | "rd_deposit"
    | "subscription"
    | "recurring"
    | "investment";

export type ForecastScheduledItem = {
    label: string;
    amount: number;
    dueDate: string; // YYYY-MM-DD (IST)
    type: ForecastScheduledItemType;
    source: "liability" | "subscription" | "detected" | "deposit";
};

export type ForecastPendingInflow = {
    label: string;
    amount: number;
    expectedDate: string; // YYYY-MM-DD (IST)
    type: "receivable" | "fd_maturity";
};

export type ForecastSalaryInfo = {
    status: "received" | "expected" | "overdue" | "none";
    expectedDay: number | null;
    amount: number;
    source: "history" | "profile" | "fallback";
};

export type ForecastConfidence = {
    level: "HIGH" | "MEDIUM" | "LOW";
    score: number;
    reasons: string[];
};

export type MonthEndForecastResult = {
    monthlyIncome: number;
    monthlyExpense: number;
    liveBalance: number;
    currentBalance: number;
    remainingDays: number;
    expectedRemainingIncome: number;
    expectedRemainingExpense: number;
    expectedRemainingScheduled: number;
    expectedRemainingVariable: number;
    salaryAlreadyReceived: boolean;
    salaryInfo: ForecastSalaryInfo;
    scheduledItems: ForecastScheduledItem[];
    pendingInflows: ForecastPendingInflow[];
    range: { low: number; high: number };
    weekendFactor: number;
    confidence: ForecastConfidence;
    projection: Array<{ month: string; balance: number }>;
};

type PredictionTx = {
    id?: string;
    amount: number | null;
    merchant?: string | null;
    timestamp?: Date | string | null;
    type?: string | null;
    transactionType?: string | null;
    goalId?: string | null;
    notes?: string | null;
    category?: { name?: string | null } | null;
};

type IstParts = {
    year: number;
    month: number; // 1-12
    day: number; // 1-31
    weekday: number; // 0=Sun..6=Sat
    dateKey: string; // YYYY-MM-DD
    monthKey: string; // YYYY-MM
};

function getIstParts(date: Date): IstParts {
    const dateKey = date.toLocaleDateString("en-CA", { timeZone: IST_TIMEZONE });
    const [year, month, day] = dateKey.split("-").map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return {
        year,
        month,
        day,
        weekday,
        dateKey,
        monthKey: `${year}-${String(month).padStart(2, "0")}`,
    };
}

function daysInCalendarMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function istMidnightUtc(year: number, month: number, day: number): Date {
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

function formatDateKey(year: number, month: number, day: number): string {
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function shiftDateKeyByMonths(year: number, month: number, day: number, deltaMonths: number): {
    year: number;
    month: number;
    day: number;
    dateKey: string;
} {
    const total = (month - 1) + deltaMonths;
    const ny = year + Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12 + 1;
    const nd = Math.min(day, daysInCalendarMonth(ny, nm));
    return { year: ny, month: nm, day: nd, dateKey: formatDateKey(ny, nm, nd) };
}

function shiftDateKeyByDays(dateKey: string, deltaDays: number): string {
    const [y, m, d] = dateKey.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return formatDateKey(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

function dayDiffBetweenKeys(fromKey: string, toKey: string): number {
    const [fy, fm, fd] = fromKey.split("-").map(Number);
    const [ty, tm, td] = toKey.split("-").map(Number);
    return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / DAY_MS);
}

function median(values: number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isSalaryTx(tx: PredictionTx): boolean {
    const categoryName = (tx.category?.name || "").trim().toLowerCase();
    const txType = (tx.transactionType || tx.type || "").trim().toLowerCase();
    return categoryName === "salary" || txType === "salary";
}

function isRefundTx(tx: PredictionTx): boolean {
    const categoryName = (tx.category?.name || "").trim().toLowerCase();
    const txType = (tx.transactionType || tx.type || "").trim().toUpperCase();
    return categoryName === "refund" || txType === "REFUND";
}

function isInvestmentDebit(tx: PredictionTx): boolean {
    const txType = (tx.transactionType || tx.type || "").trim().toUpperCase();
    const catLower = (tx.category?.name || "").trim().toLowerCase();
    const merchant = tx.merchant || "";
    return (
        INVESTMENT_TYPES.has(txType) ||
        INVESTMENT_CATEGORIES.has(catLower) ||
        INVESTMENT_MERCHANT_REGEX.test(merchant)
    );
}

function summarizeCashflow(txs: PredictionTx[]) {
    let income = 0;
    let nonRefundIncome = 0;
    let expense = 0;
    let hasSalary = false;

    for (const tx of txs) {
        if (isInternalTransfer(tx.type, tx.transactionType, tx.merchant, tx.notes)) continue;
        const impact = getTransactionImpact(tx.amount || 0, tx.type, tx.transactionType);
        if (impact >= 0) {
            income += impact;
            if (!isRefundTx(tx)) {
                nonRefundIncome += impact;
            }
            if (isSalaryTx(tx) && impact > 0) hasSalary = true;
        } else {
            expense += Math.abs(impact);
        }
    }

    return { income, nonRefundIncome, expense, hasSalary };
}

function stepForward(dateKey: string, interval: RecurringInterval, anchorDay?: number): string {
    const [y, m, d] = dateKey.split("-").map(Number);
    switch (interval) {
        case "weekly":
            return shiftDateKeyByDays(dateKey, 7);
        case "biweekly":
            return shiftDateKeyByDays(dateKey, 14);
        case "quarterly":
            return shiftDateKeyByMonths(y, m, anchorDay ?? d, 3).dateKey;
        case "annual":
            return shiftDateKeyByMonths(y, m, anchorDay ?? d, 12).dateKey;
        case "monthly":
        default:
            return shiftDateKeyByMonths(y, m, anchorDay ?? d, 1).dateKey;
    }
}

function projectOccurrencesInWindow(
    anchorKey: string,
    interval: RecurringInterval,
    strictlyAfterKey: string | null,
    windowStartKey: string,
    windowEndKey: string,
): string[] {
    const anchorDay = Number(anchorKey.split("-")[2]);
    let cursor = anchorKey;
    const minKey = strictlyAfterKey && strictlyAfterKey > windowStartKey ? shiftDateKeyByDays(strictlyAfterKey, 1) : windowStartKey;
    let guard = 0;
    while (cursor < minKey && guard < 120) {
        cursor = stepForward(cursor, interval, anchorDay);
        guard++;
    }
    const dates: string[] = [];
    while (cursor >= minKey && cursor <= windowEndKey && dates.length < 10) {
        dates.push(cursor);
        cursor = stepForward(cursor, interval, anchorDay);
    }
    return dates;
}

async function safeFindMany<T>(fn: () => Promise<T[]>): Promise<T[]> {
    try {
        const res = await fn();
        return Array.isArray(res) ? res : [];
    } catch {
        return [];
    }
}

function amountNear(a: number, b: number, toleranceRatio = 0.1): boolean {
    if (a <= 0 || b <= 0) return false;
    return Math.abs(a - b) / Math.max(a, b) <= toleranceRatio;
}

function computeWeekendFactor(
    txs: PredictionTx[],
    matchedIds: Set<string>,
    nowParts: IstParts,
    nowMs: number,
): { factor: number; applied: boolean } {
    const ninetyDaysAgoMs = nowMs - 90 * DAY_MS;
    let weekdaySpend = 0;
    let weekendSpend = 0;
    let earliestMs = nowMs;

    for (const tx of txs) {
        if (!tx.timestamp) continue;
        if (tx.id && matchedIds.has(tx.id)) continue;
        if (tx.goalId) continue;
        if (isInternalTransfer(tx.type, tx.transactionType, tx.merchant, tx.notes)) continue;
        if (isInvestmentDebit(tx)) continue;
        const impact = getTransactionImpact(tx.amount || 0, tx.type, tx.transactionType);
        if (impact >= 0) continue;
        const dt = new Date(tx.timestamp);
        const ms = dt.getTime();
        if (!Number.isFinite(ms) || ms < ninetyDaysAgoMs || ms > nowMs) continue;
        if (ms < earliestMs) earliestMs = ms;
        const parts = getIstParts(dt);
        if (parts.weekday === 0 || parts.weekday === 6) {
            weekendSpend += Math.abs(impact);
        } else {
            weekdaySpend += Math.abs(impact);
        }
    }

    const spanDays = Math.round((nowMs - earliestMs) / DAY_MS);
    if (spanDays < 21 || weekdaySpend <= 0 || weekendSpend <= 0) {
        return { factor: 1, applied: false };
    }

    let weekdayCount = 0;
    let weekendCount = 0;
    const startKey = getIstParts(new Date(earliestMs)).dateKey;
    const total = Math.min(90, Math.max(1, dayDiffBetweenKeys(startKey, nowParts.dateKey) + 1));
    for (let i = 0; i < total; i++) {
        const key = shiftDateKeyByDays(nowParts.dateKey, -i);
        const [y, m, d] = key.split("-").map(Number);
        const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        if (wd === 0 || wd === 6) weekendCount++;
        else weekdayCount++;
    }

    if (weekdayCount < 10 || weekendCount < 4) {
        return { factor: 1, applied: false };
    }

    const weekdayAvg = weekdaySpend / weekdayCount;
    const weekendAvg = weekendSpend / weekendCount;
    const factor = clamp(roundTo(weekendAvg / weekdayAvg, 2), 0.65, 2.0);
    return { factor, applied: Math.abs(factor - 1) >= 0.1 };
}

function countRemainingDayTypes(year: number, month: number, day: number, daysInMonth: number) {
    let weekdays = 0;
    let weekends = 0;
    for (let d = day + 1; d <= daysInMonth; d++) {
        const wd = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
        if (wd === 0 || wd === 6) weekends++;
        else weekdays++;
    }
    return { weekdays, weekends };
}

function buildSalaryForecast(params: {
    historyTxs: PredictionTx[];
    mtd: { income: number; nonRefundIncome: number; hasSalary: boolean };
    fallbackMonthlyIncome: number;
    todayDay: number;
    daysInMonth: number;
    remainingDays: number;
    currentMonthKey: string;
}): {
    monthlyIncome: number;
    expectedRemainingIncome: number;
    salaryAlreadyReceived: boolean;
    salaryInfo: ForecastSalaryInfo;
} {
    const { historyTxs, mtd, fallbackMonthlyIncome, todayDay, daysInMonth, remainingDays, currentMonthKey } = params;

    // Group historical tagged salary credits (with timestamps) by IST month.
    const byMonth = new Map<string, { total: number; latestDay: number }>();
    for (const tx of historyTxs) {
        if (!tx.timestamp || !isSalaryTx(tx)) continue;
        if (isInternalTransfer(tx.type, tx.transactionType, tx.merchant, tx.notes)) continue;
        const impact = getTransactionImpact(tx.amount || 0, tx.type, tx.transactionType);
        if (impact <= 0) continue;
        const parts = getIstParts(new Date(tx.timestamp));
        const existing = byMonth.get(parts.monthKey);
        if (existing) {
            existing.total += impact;
            existing.latestDay = Math.max(existing.latestDay, parts.day);
        } else {
            byMonth.set(parts.monthKey, { total: impact, latestDay: parts.day });
        }
    }

    const monthlyEntries = Array.from(byMonth.entries())
        .filter(([mKey]) => mKey !== currentMonthKey)
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 6);

    if (monthlyEntries.length > 0) {
        const expectedSalary = Math.round(median(monthlyEntries.map(([, v]) => v.total)));
        const expectedPayday = Math.round(median(monthlyEntries.map(([, v]) => v.latestDay)));
        const effectivePayday = Math.min(Math.max(1, expectedPayday), daysInMonth);

        if (mtd.hasSalary) {
            return {
                monthlyIncome: expectedSalary,
                expectedRemainingIncome: 0,
                salaryAlreadyReceived: true,
                salaryInfo: { status: "received", expectedDay: effectivePayday, amount: expectedSalary, source: "history" },
            };
        }

        if (remainingDays === 0) {
            return {
                monthlyIncome: expectedSalary,
                expectedRemainingIncome: 0,
                salaryAlreadyReceived: false,
                salaryInfo: { status: "overdue", expectedDay: effectivePayday, amount: expectedSalary, source: "history" },
            };
        }

        if (effectivePayday >= todayDay) {
            return {
                monthlyIncome: expectedSalary,
                expectedRemainingIncome: expectedSalary,
                salaryAlreadyReceived: false,
                salaryInfo: { status: "expected", expectedDay: effectivePayday, amount: expectedSalary, source: "history" },
            };
        }

        // Grace window: if payday was up to 7 days ago (e.g. weekend/holiday delay), still expect salary.
        if (todayDay - effectivePayday <= 7) {
            return {
                monthlyIncome: expectedSalary,
                expectedRemainingIncome: expectedSalary,
                salaryAlreadyReceived: false,
                salaryInfo: { status: "overdue", expectedDay: effectivePayday, amount: expectedSalary, source: "history" },
            };
        }

        return {
            monthlyIncome: expectedSalary,
            expectedRemainingIncome: 0,
            salaryAlreadyReceived: false,
            salaryInfo: { status: "overdue", expectedDay: effectivePayday, amount: expectedSalary, source: "history" },
        };
    }

    // Fallback when no historical timestamped salary entries exist.
    const salaryAlreadyReceived =
        mtd.hasSalary || (fallbackMonthlyIncome > 0 && mtd.nonRefundIncome >= fallbackMonthlyIncome * 0.6);

    const expectedRemainingIncome =
        remainingDays > 0 && !salaryAlreadyReceived
            ? Math.max(0, fallbackMonthlyIncome - mtd.nonRefundIncome)
            : 0;

    return {
        monthlyIncome: fallbackMonthlyIncome,
        expectedRemainingIncome,
        salaryAlreadyReceived,
        salaryInfo: {
            status: fallbackMonthlyIncome <= 0 ? "none" : salaryAlreadyReceived ? "received" : "expected",
            expectedDay: null,
            amount: fallbackMonthlyIncome,
            source: fallbackMonthlyIncome > 0 ? "profile" : "fallback",
        },
    };
}

export async function predictMonthEndBalance(now: Date = new Date()): Promise<MonthEndForecastResult> {
    const profile = await getEnhancedProfile();
    const ist = getIstParts(now);
    const { year, month, day, dateKey: todayKey, monthKey } = ist;
    const daysInMonth = daysInCalendarMonth(year, month);
    const remainingDays = Math.max(0, daysInMonth - day);
    const monthEndKey = formatDateKey(year, month, daysInMonth);

    const monthStart = istMidnightUtc(year, month, 1);
    const monthEnd = istMidnightUtc(
        month === 12 ? year + 1 : year,
        month === 12 ? 1 : month + 1,
        1,
    );
    const sixMonthsAgo = new Date(now.getTime() - 185 * DAY_MS);

    const mtdTxs = (await prisma.transaction.findMany({
        where: { timestamp: { gte: monthStart, lt: monthEnd } },
        include: { category: true },
    })) as PredictionTx[];

    let fallbackMonthlyIncome = profile?.monthlyIncome ?? 0;
    let fallbackMonthlyExpense = profile?.monthlyExpenses ?? 0;

    if (!profile) {
        const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS);
        const recentTxs = (await prisma.transaction.findMany({
            where: { timestamp: { gte: thirtyDaysAgo } },
            include: { category: true },
        })) as PredictionTx[];
        const fallback = summarizeCashflow(recentTxs);
        fallbackMonthlyIncome = fallback.income;
        fallbackMonthlyExpense = fallback.expense;
    }

    const [
        historyTxs,
        efBurn,
        subscriptions,
        loans,
        cards,
        bnpls,
        borrowedList,
        rds,
        fds,
        receivables,
        memoryRows,
    ] = await Promise.all([
        safeFindMany(() =>
            prisma.transaction.findMany({
                where: { timestamp: { gte: sixMonthsAgo, lt: monthEnd } },
                include: { category: true },
            }) as Promise<PredictionTx[]>,
        ),
        calculateEmergencyFundBurnRate({ now, profileMonthlyExpenses: fallbackMonthlyExpense }).catch(() => null),
        safeFindMany(() =>
            prisma.subscription.findMany({
                where: { active: true },
                select: { id: true, merchant: true, amount: true, interval: true, nextCharge: true, active: true },
            }),
        ),
        safeFindMany(() =>
            prisma.loanLiability.findMany({
                select: {
                    id: true,
                    loanType: true,
                    outstandingBalance: true,
                    emiAmount: true,
                    emiDebitDate: true,
                    remainingEmiCount: true,
                    lastEmiDeductionDate: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.creditCardLiability.findMany({
                select: {
                    id: true,
                    currentOutstanding: true,
                    paymentDueDay: true,
                    lastStatementAmount: true,
                    amountPaidSinceStatement: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.bnplLiability.findMany({
                where: { isClosed: false },
                select: {
                    id: true,
                    provider: true,
                    currentOutstanding: true,
                    monthlyInstallment: true,
                    paymentDueDay: true,
                    remainingInstallments: true,
                    lastPaymentDeductionDate: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.borrowedLiability.findMany({
                where: { isClosed: false },
                select: {
                    id: true,
                    lenderName: true,
                    outstandingAmount: true,
                    installmentAmount: true,
                    repaymentFrequency: true,
                    nextRepaymentDate: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.rDAccount.findMany({
                where: { isMatured: false },
                select: {
                    id: true,
                    bankName: true,
                    monthlyDepositAmount: true,
                    rdDepositDay: true,
                    maturityDate: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.fDAccount.findMany({
                where: { isMatured: false, autoRenewal: false },
                select: {
                    id: true,
                    bankName: true,
                    principalAmount: true,
                    currentWorth: true,
                    maturityDate: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.receivableAsset.findMany({
                select: {
                    id: true,
                    name: true,
                    principalAmount: true,
                    currentWorth: true,
                    expectedReturnDate: true,
                },
            }),
        ),
        safeFindMany(() =>
            prisma.aIMemory.findMany({
                where: {
                    OR: [
                        { key: { startsWith: "notif_paid_" } },
                        { key: { startsWith: "notif_recv_settled_" } },
                    ],
                },
                select: { key: true, value: true },
                orderBy: { updatedAt: "desc" },
            }),
        ),
    ]);

    const memoryMap = new Map<string, string>();
    for (const row of memoryRows) {
        if (!memoryMap.has(row.key)) {
            memoryMap.set(row.key, row.value);
        }
    }

    const mtd = summarizeCashflow(mtdTxs);
    const salaryResult = buildSalaryForecast({
        historyTxs,
        mtd,
        fallbackMonthlyIncome,
        todayDay: day,
        daysInMonth,
        remainingDays,
        currentMonthKey: monthKey,
    });

    // Index MTD debits for paid-this-cycle matching (without relying solely on AIMemory).
    const mtdDebits = mtdTxs
        .filter((tx) => getTransactionImpact(tx.amount || 0, tx.type, tx.transactionType) < 0)
        .map((tx) => ({
            amount: Math.abs(tx.amount || 0),
            merchant: tx.merchant || "",
            merchantKey: normalizeCommitmentKey(tx.merchant || "unknown"),
            textBlob: `${tx.merchant || ""} ${tx.notes || ""} ${tx.category?.name || ""}`.toLowerCase(),
            dateKey: tx.timestamp ? getIstParts(new Date(tx.timestamp)).dateKey : todayKey,
        }));

    const mtdMerchantKeys = new Set(mtdDebits.map((d) => d.merchantKey));
    const mtdMerchantKeysToday = new Set(mtdDebits.filter((d) => d.dateKey === todayKey).map((d) => d.merchantKey));

    const scheduledItems: ForecastScheduledItem[] = [];
    const pendingInflows: ForecastPendingInflow[] = [];
    const liabilityCheckList: Array<{ amount: number; dueDay: number }> = [];
    let fullMonthLiabilityOutflow = 0;

    // 1. Loan EMIs
    for (const loan of loans) {
        if (loan.outstandingBalance <= 0 || loan.emiAmount <= 0) continue;
        if (loan.remainingEmiCount !== null && loan.remainingEmiCount <= 0) continue;
        const dueAmt = Math.min(loan.emiAmount, loan.outstandingBalance);
        fullMonthLiabilityOutflow += dueAmt;
        const dueDay = Math.min(Math.max(1, Math.floor(loan.emiDebitDate)), daysInMonth);
        liabilityCheckList.push({ amount: dueAmt, dueDay });

        const dueKey = formatDateKey(year, month, dueDay);
        const alreadyPaid =
            memoryMap.get(`notif_paid_loan_${loan.id}`) === monthKey ||
            (loan.lastEmiDeductionDate ? getIstParts(new Date(loan.lastEmiDeductionDate)).monthKey === monthKey : false) ||
            mtdDebits.some(
                (d) =>
                    amountNear(d.amount, dueAmt, 0.08) &&
                    (/\b(?:emi|loan)\b/.test(d.textBlob) || d.textBlob.includes(loan.loanType.toLowerCase())),
            );

        if (!alreadyPaid && dueKey >= todayKey && dueKey <= monthEndKey) {
            scheduledItems.push({
                label: `${loan.loanType} Loan EMI`,
                amount: Math.round(dueAmt),
                dueDate: dueKey,
                type: "loan_emi",
                source: "liability",
            });
        }
    }

    // 2. Credit Card unpaid statement due this month (current month cashflow timing only; not added to future months).
    for (const card of cards) {
        const unpaid = Math.max(0, card.lastStatementAmount - card.amountPaidSinceStatement);
        if (unpaid <= 0) continue;
        const dueDay = Math.min(Math.max(1, Math.floor(card.paymentDueDay)), daysInMonth);
        const dueKey = formatDateKey(year, month, dueDay);
        liabilityCheckList.push({ amount: unpaid, dueDay });

        if (dueKey >= todayKey && dueKey <= monthEndKey) {
            scheduledItems.push({
                label: "Credit Card Bill",
                amount: Math.round(unpaid),
                dueDate: dueKey,
                type: "credit_card",
                source: "liability",
            });
        }
    }

    // 3. BNPL installments
    for (const bnpl of bnpls) {
        if (bnpl.currentOutstanding <= 0) continue;
        if (bnpl.remainingInstallments !== null && bnpl.remainingInstallments <= 0) continue;
        const rawDue = bnpl.monthlyInstallment > 0 ? bnpl.monthlyInstallment : bnpl.currentOutstanding;
        const dueAmt = Math.min(rawDue, bnpl.currentOutstanding);
        fullMonthLiabilityOutflow += dueAmt;
        const dueDay = Math.min(Math.max(1, Math.floor(bnpl.paymentDueDay)), daysInMonth);
        liabilityCheckList.push({ amount: dueAmt, dueDay });

        const dueKey = formatDateKey(year, month, dueDay);
        const providerKey = bnpl.provider.trim().toLowerCase();
        const alreadyPaid =
            memoryMap.get(`notif_paid_bnpl_${bnpl.id}`) === monthKey ||
            (bnpl.lastPaymentDeductionDate
                ? getIstParts(new Date(bnpl.lastPaymentDeductionDate)).monthKey === monthKey
                : false) ||
            mtdDebits.some((d) => amountNear(d.amount, dueAmt, 0.08) && d.textBlob.includes(providerKey));

        if (!alreadyPaid && dueKey >= todayKey && dueKey <= monthEndKey) {
            scheduledItems.push({
                label: bnpl.provider,
                amount: Math.round(dueAmt),
                dueDate: dueKey,
                type: "bnpl",
                source: "liability",
            });
        }
    }

    // 4. Borrowed repayments
    for (const item of borrowedList) {
        if (item.outstandingAmount <= 0 || !item.nextRepaymentDate) continue;
        const rawDue = item.installmentAmount && item.installmentAmount > 0 ? item.installmentAmount : item.outstandingAmount;
        const dueAmt = Math.min(rawDue, item.outstandingAmount);
        if (item.repaymentFrequency === "MONTHLY") fullMonthLiabilityOutflow += dueAmt;
        else if (item.repaymentFrequency === "QUARTERLY") fullMonthLiabilityOutflow += dueAmt / 3;

        const dueKey = getIstParts(new Date(item.nextRepaymentDate)).dateKey;
        const alreadyPaid = memoryMap.get(`notif_paid_borrowed_${item.id}`) === dueKey;
        if (!alreadyPaid && dueKey >= todayKey && dueKey <= monthEndKey) {
            scheduledItems.push({
                label: `Repayment · ${item.lenderName}`,
                amount: Math.round(dueAmt),
                dueDate: dueKey,
                type: "borrowed",
                source: "liability",
            });
        }
    }

    // 5. RD deposits
    for (const rd of rds) {
        if (rd.monthlyDepositAmount <= 0) continue;
        const dueDay = Math.min(Math.max(1, Math.floor(rd.rdDepositDay)), daysInMonth);
        const dueKey = formatDateKey(year, month, dueDay);
        if (rd.maturityDate && getIstParts(new Date(rd.maturityDate)).dateKey < dueKey) continue;
        fullMonthLiabilityOutflow += rd.monthlyDepositAmount;
        liabilityCheckList.push({ amount: rd.monthlyDepositAmount, dueDay });

        const bankLower = rd.bankName.trim().toLowerCase();
        const alreadyPaid =
            memoryMap.get(`notif_paid_rd_${rd.id}`) === monthKey ||
            mtdDebits.some(
                (d) =>
                    amountNear(d.amount, rd.monthlyDepositAmount, 0.05) &&
                    (/\brd\b|recurring\s*deposit/.test(d.textBlob) || (bankLower.length >= 3 && d.textBlob.includes(bankLower))),
            );

        if (!alreadyPaid && dueKey >= todayKey && dueKey <= monthEndKey) {
            scheduledItems.push({
                label: `${rd.bankName} RD Deposit`,
                amount: Math.round(rd.monthlyDepositAmount),
                dueDate: dueKey,
                type: "rd_deposit",
                source: "deposit",
            });
        }
    }

    // 6. Subscriptions & detected recurring living commitments (via efBurnRate -> zero double-counting with variable).
    const subById = new Map(subscriptions.map((s) => [s.id, s]));
    const recurringLivingItems = efBurn?.recurringItems ?? [];
    const handledLivingMerchantKeys = new Set<string>();
    let fullMonthRecurringLiving = 0;

    for (const item of recurringLivingItems) {
        const sub = item.subscriptionId ? subById.get(item.subscriptionId) : undefined;
        const interval = normalizeInterval(sub?.interval ?? item.interval);
        const amount = Math.abs(item.amount || 0);
        if (amount <= 0) continue;

        const lastSeenKey = getIstParts(new Date(item.lastSeen)).dateKey;
        const anchorKey = sub?.nextCharge ? getIstParts(new Date(sub.nextCharge)).dateKey : lastSeenKey;
        const strictlyAfterKey = sub?.nextCharge ? null : lastSeenKey;
        const occurrences = projectOccurrencesInWindow(anchorKey, interval, strictlyAfterKey, todayKey, monthEndKey);
        const anchorDay = Number(anchorKey.split("-")[2]);

        // Only treat amount match as a liability duplicate if keyword matches OR due day is within ±3 days.
        const isLiabilityDup =
            LIABILITY_KEYWORD_REGEX.test(`${item.merchant} ${item.category}`) ||
            liabilityCheckList.some(
                (l) => amountNear(l.amount, amount, 0.05) && Math.abs(l.dueDay - anchorDay) <= 3,
            );
        if (isLiabilityDup) continue;

        handledLivingMerchantKeys.add(item.merchantKey);
        fullMonthRecurringLiving += toMonthlyEquivalent(amount, interval);

        for (const dueKey of occurrences) {
            if (interval === "monthly" || interval === "quarterly" || interval === "annual") {
                if (mtdMerchantKeys.has(item.merchantKey)) continue;
            }
            if (dueKey === todayKey) {
                const paidKey = item.subscriptionId
                    ? memoryMap.get(`notif_paid_rec_sub_${item.subscriptionId}`)
                    : memoryMap.get(`notif_paid_rec_det_${item.merchantKey}`);
                if (paidKey === todayKey || mtdMerchantKeysToday.has(item.merchantKey)) continue;
            }

            scheduledItems.push({
                label: item.merchant,
                amount: Math.round(amount),
                dueDate: dueKey,
                type: item.source === "confirmed" || item.category.toLowerCase() === "subscription" ? "subscription" : "recurring",
                source: item.source === "confirmed" ? "subscription" : "detected",
            });
        }
    }

    // 7. Recurring investments / SIPs (excluded from EF burn rate, but still debited from bank balance).
    const investmentSourceTxs: CommitmentSourceTx[] = historyTxs
        .filter((tx) => {
            if (!tx.timestamp || !tx.id) return false;
            if (!isInvestmentDebit(tx)) return false;
            const impact = getTransactionImpact(tx.amount || 0, tx.type, tx.transactionType);
            return impact < 0;
        })
        .map((tx) => ({
            id: tx.id as string,
            amount: Math.abs(tx.amount || 0),
            merchant: tx.merchant || "Investment",
            timestamp: tx.timestamp as Date | string,
            // Pass as Bills internally so 2+ consecutive monthly SIPs qualify under high-confidence recurring rules.
            categoryName: "Bills",
        }));

    const { commitments: invCommitments, matchedTxIds: invMatchedIds } =
        investmentSourceTxs.length > 0
            ? buildRecurringCommitments({
                  transactions: investmentSourceTxs,
                  subscriptions: [],
                  subPrefs: {},
                  now,
              })
            : { commitments: [], matchedTxIds: new Set<string>() };

    let fullMonthInvestmentOutflow = 0;
    for (const inv of invCommitments) {
        if (inv.amount <= 0 || handledLivingMerchantKeys.has(inv.merchantKey)) continue;
        fullMonthInvestmentOutflow += inv.monthlyEquivalent;
        const lastSeenKey = getIstParts(new Date(inv.lastSeen)).dateKey;
        const occurrences = projectOccurrencesInWindow(lastSeenKey, inv.interval, lastSeenKey, todayKey, monthEndKey);

        for (const dueKey of occurrences) {
            if (inv.interval === "monthly" || inv.interval === "quarterly" || inv.interval === "annual") {
                if (mtdMerchantKeys.has(inv.merchantKey)) continue;
            }
            if (dueKey === todayKey && mtdMerchantKeysToday.has(inv.merchantKey)) continue;
            scheduledItems.push({
                label: inv.merchant,
                amount: Math.round(inv.amount),
                dueDate: dueKey,
                type: "investment",
                source: "detected",
            });
        }
    }

    // 8. Pending inflows (informational only — never inflate conservative balance).
    for (const rec of receivables) {
        if (!rec.expectedReturnDate || rec.principalAmount <= 0) continue;
        if (memoryMap.get(`notif_recv_settled_${rec.id}`) === "settled") continue;
        const expectedKey = getIstParts(new Date(rec.expectedReturnDate)).dateKey;
        if (expectedKey >= todayKey && expectedKey <= monthEndKey) {
            pendingInflows.push({
                label: rec.name,
                amount: Math.round(rec.currentWorth || rec.principalAmount),
                expectedDate: expectedKey,
                type: "receivable",
            });
        }
    }

    for (const fd of fds) {
        if (!fd.maturityDate) continue;
        const matKey = getIstParts(new Date(fd.maturityDate)).dateKey;
        if (matKey >= todayKey && matKey <= monthEndKey) {
            pendingInflows.push({
                label: `${fd.bankName} FD Maturity`,
                amount: Math.round(fd.currentWorth || fd.principalAmount),
                expectedDate: matKey,
                type: "fd_maturity",
            });
        }
    }

    scheduledItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amount - a.amount);
    pendingInflows.sort((a, b) => a.expectedDate.localeCompare(b.expectedDate));

    // Only count scheduled outflows when days remain (last day of month keeps live balance invariant).
    const activeScheduledItems = remainingDays === 0 ? [] : scheduledItems;
    const expectedRemainingScheduled = activeScheduledItems.reduce((sum, item) => sum + item.amount, 0);

    // Variable baseline: prefer normalized EF variable spend (excludes spikes, goals, investments, recurring).
    const hasNormalizedEf =
        efBurn !== null &&
        !efBurn.confidence.fallbackUsed &&
        (efBurn.normalizedVariableMonthlyExpenses > 0 || efBurn.recurringItems.length > 0);
    const variableMonthly = hasNormalizedEf
        ? efBurn.normalizedVariableMonthlyExpenses
        : Math.max(0, fallbackMonthlyExpense - fullMonthRecurringLiving - fullMonthLiabilityOutflow);

    const matchedIdsForWeekend = new Set<string>(invMatchedIds);
    if (efBurn) {
        for (const r of efBurn.recurringItems) {
            for (const id of r.matchedTxIds) matchedIdsForWeekend.add(id);
        }
    }

    const weekend = computeWeekendFactor(historyTxs, matchedIdsForWeekend, ist, now.getTime());
    let expectedRemainingVariable = 0;
    if (remainingDays > 0 && variableMonthly > 0) {
        if (weekend.applied) {
            const { weekdays, weekends } = countRemainingDayTypes(year, month, day, daysInMonth);
            const avgDailyWeight = (5 + 2 * weekend.factor) / 7;
            const remainingWeight = weekdays + weekends * weekend.factor;
            expectedRemainingVariable = (variableMonthly / daysInMonth) * (remainingWeight / avgDailyWeight);
        } else {
            expectedRemainingVariable = (variableMonthly / daysInMonth) * remainingDays;
        }
    }

    const roundedRemainingIncome = Math.round(salaryResult.expectedRemainingIncome);
    const roundedRemainingScheduled = Math.round(expectedRemainingScheduled);
    const roundedRemainingVariable = Math.round(expectedRemainingVariable);
    const expectedRemainingExpense = roundedRemainingScheduled + roundedRemainingVariable;

    const liveBalance = profile?.balance ?? 0;
    const monthEndBalance = Math.round(
        liveBalance + roundedRemainingIncome - expectedRemainingExpense,
    );

    // Confidence scoring
    const confidenceReasons: string[] = [];
    let score = hasNormalizedEf ? efBurn.confidence.score : 45;
    if (salaryResult.salaryInfo.source === "history") {
        score = Math.min(100, score + 10);
        if (salaryResult.salaryInfo.status === "received") {
            confidenceReasons.push("Salary already received this month.");
        } else if (salaryResult.salaryInfo.status === "expected") {
            confidenceReasons.push(`Salary expected around day ${salaryResult.salaryInfo.expectedDay}.`);
        } else if (salaryResult.salaryInfo.status === "overdue") {
            score = Math.max(0, score - 15);
            confidenceReasons.push(
                roundedRemainingIncome > 0
                    ? `Salary (day ${salaryResult.salaryInfo.expectedDay}) not seen yet; included under grace window.`
                    : `Salary (day ${salaryResult.salaryInfo.expectedDay}) not seen this month; excluded from forecast.`,
            );
        }
    } else if (salaryResult.salaryInfo.status === "expected") {
        confidenceReasons.push("Income estimated from average (no tagged salary history).");
    }

    if (activeScheduledItems.length > 0) {
        confidenceReasons.push(`${activeScheduledItems.length} scheduled bill/EMI/recurring item(s) factored in.`);
    }
    if (weekend.applied) {
        confidenceReasons.push(`Weekend spend weighted ${weekend.factor.toFixed(2)}× vs weekdays.`);
    }
    if (!hasNormalizedEf) {
        confidenceReasons.push("Using average expense fallback (limited normalized history).");
    }
    if (pendingInflows.length > 0) {
        confidenceReasons.push(`${pendingInflows.length} pending inflow(s) shown separately (not counted).`);
    }

    score = clamp(Math.round(score), 0, 100);
    const level: ForecastConfidence["level"] =
        score >= 70 ? "HIGH" : score >= 45 ? "MEDIUM" : "LOW";

    const varBandPct = level === "HIGH" ? 0.18 : level === "MEDIUM" ? 0.3 : 0.45;
    const varSpread = Math.round(roundedRemainingVariable * varBandPct);
    const overdueSalaryRisk =
        salaryResult.salaryInfo.status === "overdue" && roundedRemainingIncome > 0 ? roundedRemainingIncome : 0;

    const range = {
        low: monthEndBalance - varSpread - overdueSalaryRisk,
        high: monthEndBalance + varSpread,
    };

    const fullMonthExpense = Math.round(
        variableMonthly + fullMonthRecurringLiving + fullMonthLiabilityOutflow + fullMonthInvestmentOutflow,
    );
    const monthlySurplus = salaryResult.monthlyIncome - fullMonthExpense;

    const projection: Array<{ month: string; balance: number }> = [];
    let rolling = monthEndBalance;
    for (let i = 1; i <= 6; i++) {
        const totalMonths = (month - 1) + i;
        const fy = year + Math.floor(totalMonths / 12);
        const fm = (totalMonths % 12) + 1;
        rolling += monthlySurplus;
        projection.push({
            month: `${fy}-${String(fm).padStart(2, "0")}`,
            balance: Math.round(rolling),
        });
    }

    return {
        monthlyIncome: Math.round(salaryResult.monthlyIncome),
        monthlyExpense: fullMonthExpense,
        liveBalance: Math.round(liveBalance),
        currentBalance: monthEndBalance,
        remainingDays,
        expectedRemainingIncome: roundedRemainingIncome,
        expectedRemainingExpense,
        expectedRemainingScheduled: roundedRemainingScheduled,
        expectedRemainingVariable: roundedRemainingVariable,
        salaryAlreadyReceived: salaryResult.salaryAlreadyReceived,
        salaryInfo: salaryResult.salaryInfo,
        scheduledItems: activeScheduledItems,
        pendingInflows,
        range,
        weekendFactor: weekend.factor,
        confidence: {
            level,
            score,
            reasons: confidenceReasons,
        },
        projection,
    };
}

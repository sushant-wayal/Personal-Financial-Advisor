import { prisma } from "../lib/prisma";
import { getEnhancedProfile, isInternalTransfer } from "./analytics";
import { getTransactionImpact } from "./balance";

type PredictionTx = {
    amount: number | null;
    timestamp?: Date | string | null;
    type?: string | null;
    transactionType?: string | null;
    merchant?: string | null;
    notes?: string | null;
    category?: { name?: string | null } | null;
};

function isSalaryTx(tx: PredictionTx): boolean {
    const categoryName = (tx.category?.name || "").trim().toLowerCase();
    const txType = (tx.transactionType || tx.type || "").trim().toLowerCase();
    return categoryName === "salary" || txType === "salary";
}

function summarizeCashflow(txs: PredictionTx[]) {
    let income = 0;
    let expense = 0;
    let hasSalary = false;

    for (const tx of txs) {
        if (isInternalTransfer(tx.type, tx.transactionType, tx.merchant, tx.notes)) continue;
        const impact = getTransactionImpact(tx.amount || 0, tx.type, tx.transactionType);
        if (impact >= 0) {
            income += impact;
            if (isSalaryTx(tx) && impact > 0) hasSalary = true;
        } else {
            expense += Math.abs(impact);
        }
    }

    return { income, expense, hasSalary };
}

export async function predictMonthEndBalance(now: Date = new Date()) {
    const profile = await getEnhancedProfile();
    const year = now.getFullYear();
    const month = now.getMonth();
    const monthStart = new Date(year, month, 1);
    const monthEnd = new Date(year, month + 1, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const remainingDays = Math.max(0, daysInMonth - now.getDate());

    const mtdTxs = (await prisma.transaction.findMany({
        where: { timestamp: { gte: monthStart, lt: monthEnd } },
        include: { category: true },
    })) as PredictionTx[];

    let monthlyIncome = profile?.monthlyIncome ?? 0;
    let monthlyExpense = profile?.monthlyExpenses ?? 0;

    if (!profile) {
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const recentTxs = (await prisma.transaction.findMany({
            where: { timestamp: { gte: thirtyDaysAgo } },
            include: { category: true },
        })) as PredictionTx[];
        const fallback = summarizeCashflow(recentTxs);
        monthlyIncome = fallback.income;
        monthlyExpense = fallback.expense;
    }

    const mtd = summarizeCashflow(mtdTxs);
    const salaryAlreadyReceived =
        mtd.hasSalary || (monthlyIncome > 0 && mtd.income >= monthlyIncome * 0.6);

    const expectedRemainingIncome =
        remainingDays > 0 && !salaryAlreadyReceived
            ? Math.max(0, monthlyIncome - mtd.income)
            : 0;
    const expectedRemainingExpense =
        remainingDays > 0 && monthlyExpense > 0
            ? (monthlyExpense / daysInMonth) * remainingDays
            : 0;

    const liveBalance = profile?.balance ?? 0;
    // Project only the remaining days of the current month instead of double-counting a full month's surplus.
    const monthEndBalance = Math.round(
        liveBalance + expectedRemainingIncome - expectedRemainingExpense,
    );

    const monthlySurplus = monthlyIncome - monthlyExpense;
    const projection: Array<{ month: string; balance: number }> = [];
    let rolling = monthEndBalance;
    for (let i = 0; i < 6; i++) {
        const futureMonth = new Date(year, month + i + 1, 1);
        rolling += monthlySurplus;
        projection.push({
            month: futureMonth.toISOString().slice(0, 7),
            balance: Math.round(rolling),
        });
    }

    return {
        monthlyIncome: Math.round(monthlyIncome),
        monthlyExpense: Math.round(monthlyExpense),
        liveBalance: Math.round(liveBalance),
        currentBalance: monthEndBalance,
        remainingDays,
        expectedRemainingIncome: Math.round(expectedRemainingIncome),
        expectedRemainingExpense: Math.round(expectedRemainingExpense),
        salaryAlreadyReceived,
        projection,
    };
}

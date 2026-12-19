import { prisma } from "../lib/prisma";
import { calculateBurnRate } from "./analytics";
import { calculateEmergencyFundBurnRate, type EfBurnBreakdown } from "./efBurnRate";

export type EfStrategy = "BALANCED" | "AGGRESSIVE_EF" | "ACCELERATED_GOALS" | "STRICT";

export type EmergencyFundStatus = {
    /** User-configured number of months the fund should cover (>= 3) */
    targetMonths: number;
    /** Average monthly expenses derived from last 3 months of transactions */
    avgMonthlyExpenses: number;
    /** How much money the fund needs to hold = targetMonths × avgMonthlyExpenses */
    targetAmount: number;
    /**
     * Auto-derived attribute: portion of current bank balance allocated to EF based on active strategy & tier.
     * Includes surplus spillover from goals pool if goal targets are fully satisfied.
     */
    savedAmount: number;
    /** Portion of bank balance remaining for active goals (currentBalance - savedAmount) */
    availableBalance: number;
    /** 0–100 */
    progressPct: number;
    /** targetAmount - savedAmount, floored at 0 */
    shortfall: number;
    /** Estimated months to fill the gap at current savings capacity & EF drip rate */
    monthsToComplete: number | null;
    /** Estimated completion date */
    estimatedCompletionDate: Date | null;
    /** True when savedAmount >= targetAmount */
    isComplete: boolean;
    /** Monthly savings capacity (income - expenses or detected from transactions) */
    monthlyCapacity: number;
    /** Selected strategy preset: BALANCED | AGGRESSIVE_EF | ACCELERATED_GOALS | STRICT */
    efStrategy: EfStrategy;
    /** Allocation ratio assigned to EF (0.0 to 1.0) */
    efRatio: number;
    /** Allocation ratio assigned to Goals pool (0.0 to 1.0) */
    goalsRatio: number;
    /** Current active EF Safety Tier: 1 (Starter), 2 (Core), or 3 (Fully Funded) */
    tier: 1 | 2 | 3;
    /** Actual monthly amount dripping into Emergency Fund */
    efMonthlyDrip: number;
    /** Remaining monthly capacity available for active goals pool */
    availableGoalCapacity: number;
    /** Active carveout for MF investment suggestion */
    mfInvestableCarveout: number;
    /** Active carveout for Stock trading cycle allocation */
    stockInvestableCarveout: number;
    /** Combined active investable carveout (MF + Stocks) */
    investableCarveout: number;
    /** Detailed normalized burn-rate breakdown explaining how the EF target was computed */
    efBreakdown?: EfBurnBreakdown;
};

export function getEfStrategyRatios(
    strategy: string | undefined | null,
    progressPct: number,
    avgMonthlyExpenses: number,
    savedAmount: number,
    isComplete: boolean
): { efRatio: number; goalsRatio: number; tier: 1 | 2 | 3 } {
    if (isComplete) {
        return { efRatio: 0, goalsRatio: 1.0, tier: 3 };
    }

    // Dynamic Tier 1 Evaluation: Starter Net triggers if saved < 1 mo expense OR EF progress < 25%
    const isTier1 = savedAmount < avgMonthlyExpenses || progressPct < 25;
    const tier: 1 | 2 = isTier1 ? 1 : 2;

    switch (strategy) {
        case "AGGRESSIVE_EF":
            return isTier1
                ? { efRatio: 0.95, goalsRatio: 0.05, tier }
                : { efRatio: 0.85, goalsRatio: 0.15, tier };
        case "ACCELERATED_GOALS":
            return isTier1
                ? { efRatio: 0.70, goalsRatio: 0.30, tier }
                : { efRatio: 0.50, goalsRatio: 0.50, tier };
        case "STRICT":
            return { efRatio: 1.0, goalsRatio: 0.0, tier };
        case "BALANCED":
        default:
            return isTier1
                ? { efRatio: 0.85, goalsRatio: 0.15, tier }
                : { efRatio: 0.70, goalsRatio: 0.30, tier };
    }
}

export async function getEmergencyFundStatus(options?: {
    burnData?: Awaited<ReturnType<typeof calculateBurnRate>>;
    efBurnData?: EfBurnBreakdown;
    goals?: Array<{ targetAmount: number; currentAmount: number; spentAmount?: number; status?: string | null }>;
    profile?: any;
}): Promise<EmergencyFundStatus> {
    const [profile, efBurnData, goals, activeSuggestion] = await Promise.all([
        options?.profile ?? prisma.financialProfile.findFirst({
            select: {
                emergencyFundMonths: true,
                balance: true,
                monthlyIncome: true,
                monthlyExpenses: true,
                efStrategy: true,
                salaryCycleDays: true,
            },
        }),
        options?.efBurnData
            ? Promise.resolve(options.efBurnData)
            : options?.burnData
                ? Promise.resolve(null)
                : calculateEmergencyFundBurnRate(),
        options?.goals ?? prisma.goal.findMany({ where: { status: "ACTIVE" }, select: { targetAmount: true, currentAmount: true, spentAmount: true, status: true } }),
        prisma.investmentSuggestion.findFirst({
            where: { status: "ACTIVE" },
            select: {
                investableRate: true,
                totalInvestable: true,
                isManuallyEdited: true,
                editedEquity: true,
                editedDebt: true,
                editedGold: true,
                remainingStockBalance: true,
                totalStockInvestable: true,
            },
            orderBy: { createdAt: "desc" },
        }).catch(() => null),
    ]);

    const mfInvestableCarveout = activeSuggestion
        ? (activeSuggestion.isManuallyEdited
            ? (activeSuggestion.editedEquity ?? 0) + (activeSuggestion.editedDebt ?? 0) + (activeSuggestion.editedGold ?? 0)
            : activeSuggestion.totalInvestable)
        : 0;

    const stockInvestableCarveout = activeSuggestion
        ? Math.max(0, activeSuggestion.remainingStockBalance ?? activeSuggestion.totalStockInvestable ?? 0)
        : 0;

    const investableCarveout = mfInvestableCarveout + stockInvestableCarveout;

    const targetMonths = Math.max(3, profile?.emergencyFundMonths ?? 6);
    const rawBalance = Math.max(0, profile?.balance ?? 0);
    const currentBalance = Math.max(0, rawBalance - investableCarveout);
    const rawStrategy = profile?.efStrategy || "BALANCED";
    const efStrategy: EfStrategy = ["BALANCED", "AGGRESSIVE_EF", "ACCELERATED_GOALS", "STRICT"].includes(rawStrategy)
        ? (rawStrategy as EfStrategy)
        : "BALANCED";

    // Use normalized EF monthly burn rate (recurring commitments + normalized variable expenses
    // across a daily-rolling 6-month window including the current month).
    // Fall back to explicit burnData (for tests) or profile monthlyExpenses if unavailable.
    const computedMonthlyBurn = efBurnData
        ? efBurnData.normalizedBurnRate
        : (options?.burnData?.burnRate ?? 0);
    const avgMonthlyExpenses =
        computedMonthlyBurn > 0
            ? computedMonthlyBurn
            : Math.max(0, profile?.monthlyExpenses ?? 0);

    const targetAmount = targetMonths * avgMonthlyExpenses;

    // Step 1: Determine provisional ratios based on current balance to split liquid cash stock
    const provisionalPct = targetAmount > 0 ? (currentBalance / targetAmount) * 100 : 100;
    const provisionalIsComplete = targetAmount > 0 && currentBalance >= targetAmount;
    const provisionalRatios = getEfStrategyRatios(
        efStrategy,
        provisionalPct,
        avgMonthlyExpenses,
        currentBalance,
        provisionalIsComplete
    );

    // Initial strategy split on liquid balance
    const initialEfSaved = provisionalIsComplete
        ? targetAmount
        : Math.min(targetAmount, Math.round(currentBalance * provisionalRatios.efRatio));

    const initialGoalBalance = Math.max(0, currentBalance - initialEfSaved);

    // Step 2: Surplus Spillover from Goals to EF
    // Calculate total capital still needed across all active goals (unfunded portion of resultantTarget only).
    // Goals where currentAmount >= resultantTarget (targetAmount - spentAmount) are fully funded and contribute 0.
    // Only active goals reserve balance; completed goals spill any unused funds back to EF.
    const activeGoals = goals.filter((g) => !g.status || String(g.status).toUpperCase() === "ACTIVE");
    const totalGoalsNeeded = activeGoals.reduce((sum, g) => {
        const resultantTarget = Math.max(0, g.targetAmount - Math.max(0, g.spentAmount ?? 0));
        return sum + Math.max(0, resultantTarget - Math.max(0, g.currentAmount));
    }, 0);

    // If the goal pool has more money than all goals need, spill the entire surplus back into EF.
    // This covers three cases correctly:
    //   (a) No goals at all (goals.length === 0)      → unusedGoalSurplus = initialGoalBalance
    //   (b) All goals are fully funded                → totalGoalsNeeded = 0, all pool spills
    //   (c) Goals partially funded                   → only the leftover spills
    // Previously the `goals.length > 0` guard caused case (a) to produce 0, starving EF.
    const unusedGoalSurplus = Math.max(0, initialGoalBalance - totalGoalsNeeded);

    const savedAmount = provisionalIsComplete
        ? targetAmount
        : Math.min(targetAmount, initialEfSaved + unusedGoalSurplus);

    const availableBalance = Math.max(0, currentBalance - savedAmount);

    const shortfall = Math.max(0, targetAmount - savedAmount);
    const progressPct = targetAmount > 0 ? Math.min(100, (savedAmount / targetAmount) * 100) : 100;
    const isComplete = shortfall === 0 && targetAmount > 0;

    // Monthly capacity = strict profile budget surplus (profile.monthlyIncome - profile.monthlyExpenses)
    const monthlyCapacity = Math.max(
        0,
        Number(profile?.monthlyIncome ?? 0) - Number(profile?.monthlyExpenses ?? 0),
    );

    // Strategy ratios for the returned API response — always reflect the user's configured strategy.
    // These are NEVER overridden so the UI always shows the correct strategy label and ratios.
    const strategyRatios = getEfStrategyRatios(
        efStrategy,
        progressPct,
        avgMonthlyExpenses,
        savedAmount,
        isComplete
    );
    const efRatio = strategyRatios.efRatio;
    const goalsRatio = strategyRatios.goalsRatio;
    const tier = strategyRatios.tier;

    // Deduct configured phase investable percentage (e.g., 15% for EF_BUILDING, 40% for GOAL_SPRINT, 60% for WEALTH_BUILDING, 0% for CRISIS)
    const phaseInvestableRate = activeSuggestion?.investableRate ?? (isComplete ? 60 : 15);
    const efAndGoalsAvailableCapacity = Math.max(0, monthlyCapacity * ((100 - phaseInvestableRate) / 100));

    // Monthly drip ratios — separate from the strategy display ratios above.
    // When no active goals need monthly funding (all fully funded or no goals exist),
    // redirect 100% of non-investment monthly capacity into EF drip.
    // This only affects how the monthly flow is split; it does NOT change the strategy label.
    let efDripRatio = efRatio;
    let goalsDripRatio = goalsRatio;
    if (!isComplete && totalGoalsNeeded === 0) {
        efDripRatio = 1.0;
        goalsDripRatio = 0.0;
    }

    const efMonthlyDrip = isComplete
        ? 0
        : Math.min(shortfall, Math.round(efAndGoalsAvailableCapacity * efDripRatio));

    const availableGoalCapacity = isComplete
        ? Math.round(efAndGoalsAvailableCapacity)
        : Math.max(0, Math.round(efAndGoalsAvailableCapacity - efMonthlyDrip));

    // Suppress unused variable warnings for goalsDripRatio (used implicitly via the efDripRatio/efMonthlyDrip split)
    void goalsDripRatio;

    let monthsToComplete: number | null = null;
    let estimatedCompletionDate: Date | null = null;
    if (!isComplete && shortfall > 0 && efMonthlyDrip > 0) {
        monthsToComplete = Math.ceil(shortfall / efMonthlyDrip);
        const now = new Date();
        estimatedCompletionDate = new Date(
            now.getFullYear(),
            now.getMonth() + monthsToComplete,
            now.getDate(),
        );
    }

    return {
        targetMonths,
        avgMonthlyExpenses: Math.round(avgMonthlyExpenses),
        targetAmount: Math.round(targetAmount),
        savedAmount: Math.round(savedAmount),
        availableBalance: Math.round(availableBalance),
        progressPct: Math.round(progressPct * 10) / 10,
        shortfall: Math.round(shortfall),
        monthsToComplete,
        estimatedCompletionDate,
        isComplete,
        monthlyCapacity: Math.round(monthlyCapacity),
        efStrategy,
        efRatio,
        goalsRatio,
        tier,
        efMonthlyDrip,
        availableGoalCapacity,
        mfInvestableCarveout: Math.round(mfInvestableCarveout),
        stockInvestableCarveout: Math.round(stockInvestableCarveout),
        investableCarveout: Math.round(investableCarveout),
        efBreakdown: efBurnData ?? undefined,
    };
}

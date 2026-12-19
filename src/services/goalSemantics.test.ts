import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGoalData = vi.hoisted(() => ({
    goals: [
        {
            id: "goal-1",
            title: "Goa Trip",
            status: "ACTIVE",
            targetAmount: 50000,
            spentAmount: 30000,
            resultantTargetAmount: 20000,
            currentAmount: 20000,
            monthlyTarget: null,
            priority: 1,
            currency: "INR",
            targetDate: new Date("2027-03-01T00:00:00.000Z"),
            notes: null,
            progressPct: 100,
            recommendedMonthlyContribution: 0,
            requiredMonthly: 0,
            requiredMonthlyLabel: "₹0",
            health: "Ahead of Schedule",
            confidenceScore: 100,
            eta: null,
        },
    ],
    completedGoals: [] as Array<Record<string, unknown>>,
}));

vi.mock("./goals", () => ({
    listGoals: vi.fn(async () => mockGoalData.goals),
    listCompletedGoals: vi.fn(async () => mockGoalData.completedGoals),
    getGoalOverview: vi.fn(async () => ({
        goals: mockGoalData.goals,
        completedGoals: mockGoalData.completedGoals,
        conflicts: [],
        monthlyCapacity: 25000,
        monthlyCapacityLabel: "₹25,000",
        totalRecommendedMonthlyContribution: 0,
        totalRecommendedMonthlyContributionLabel: "₹0",
        allocation: { summary: "Funded", utilizationPct: 0, tradeoffs: [] },
        allocationScenarios: [],
    })),
    predictETA: vi.fn(() => null),
    recommendMonthlyContribution: vi.fn((cur: number, target: number, months: number) =>
        Math.max(0, (target - cur) / Math.max(1, months)),
    ),
}));

vi.mock("../lib/prisma", () => ({
    prisma: {
        transaction: { findMany: vi.fn(async () => []), aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })) },
        financialProfile: { findFirst: vi.fn(async () => ({ balance: 60000, currency: "INR", monthlyIncome: 80000, monthlyExpenses: 40000, emergencyFundMonths: 6 })) },
        subscription: { findMany: vi.fn(async () => []) },
        aIMemory: { findMany: vi.fn(async () => []) },
        financialInsight: { findMany: vi.fn(async () => []) },
        investmentSuggestion: { findFirst: vi.fn(async () => null) },
        goal: { findMany: vi.fn(async () => []) },
    },
}));

vi.mock("./analytics", () => ({
    calculateBurnRate: vi.fn(async () => ({ burnRate: 30000 })),
    calculateMonthlySavingsRate: vi.fn(async () => ({ savingsRate: 30, monthlySavings: 40000 })),
    calculateRunway: vi.fn(async () => ({ runwayMonths: 6 })),
    categoryBreakdown: vi.fn(async () => []),
    monthlyTrend: vi.fn(async () => []),
    calculateAveragedMonthlyIncomeAndExpense: vi.fn(async () => ({ monthlyIncome: 80000, monthlyExpenses: 40000 })),
}));

vi.mock("./budgets", () => ({ getEnrichedBudgets: vi.fn(async () => []) }));
vi.mock("./investmentEngine", () => ({ getOrGenerateInvestmentSuggestion: vi.fn(async () => null) }));
vi.mock("./RiskVolatilityService", () => ({
    analyzeRiskAndVolatility: vi.fn(async () => ({
        summary: {
            overallVolatilityScore: 20,
            riskLevel: "Low",
            spendStability: { predictable: true },
            highRiskCategories: [],
            predictedSpendRange: { min: 25000, max: 35000 },
            recommendations: [],
        },
    })),
}));
const mockGenerateText = vi.hoisted(() => vi.fn(async () => ({ text: "[]" })));
vi.mock("./gemini", () => ({ generateText: mockGenerateText }));

import { buildAdvisorSystemPrompt, buildFinancialContext } from "./aiContext";
import { executeAdvisorTool } from "./advisor/tools/advisorExecutor";
import { generateAIRecommendations } from "./AIGoalAdvisorService";
import { getEmergencyFundStatus } from "./emergencyFund";

describe("Goal spentAmount vs remaining gap semantics", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("buildFinancialContext computes remainingShortfall and overallProgressPercent from resultantTargetAmount, not targetAmount", async () => {
        const ctx = await buildFinancialContext(12);

        expect(ctx.goals).toHaveLength(1);
        expect(ctx.goals[0].targetAmount).toBe(50000);
        expect(ctx.goals[0].spentAmount).toBe(30000);
        expect(ctx.goals[0].resultantTargetAmount).toBe(20000);
        expect(ctx.goals[0].remainingShortfall).toBe(0);
        expect(ctx.goals[0].isFunded).toBe(true);
        expect(ctx.goals[0].progressPct).toBe(100);
        expect(ctx.goals[0].recommendedMonthlyContribution).toBe(0);

        expect(ctx.goalSummary.totalTargetAmount).toBe(50000);
        expect(ctx.goalSummary.totalSpentAmount).toBe(30000);
        expect(ctx.goalSummary.totalResultantTargetAmount).toBe(20000);
        expect(ctx.goalSummary.totalRemainingShortfall).toBe(0);
        expect(ctx.goalSummary.overallProgressPercent).toBe(100);

        const prompt = buildAdvisorSystemPrompt();
        expect(prompt).toContain("spentAmount");
        expect(prompt).toContain("NOT a remaining gap");
    });

    it("queryGoals advisor tool returns derived remainingShortfall and resultantTargetAmount", async () => {
        const res = await executeAdvisorTool("queryGoals", {});
        const data = res.data as { goals: Array<Record<string, unknown>> };

        expect(data.goals).toHaveLength(1);
        expect(data.goals[0].spentAmount).toBe(30000);
        expect(data.goals[0].resultantTargetAmount).toBe(20000);
        expect(data.goals[0].remainingShortfall).toBe(0);
        expect(data.goals[0].isFunded).toBe(true);
    });

    it("AIGoalAdvisorService prompt separates Already Spent from Remaining Shortfall", async () => {
        await generateAIRecommendations();

        expect(mockGenerateText).toHaveBeenCalledTimes(1);
        const promptArg = (mockGenerateText.mock.calls[0] as unknown[])[0] as string;
        expect(promptArg).toContain("Original Target: ₹50,000 | Already Spent: ₹30,000 | Remaining Target: ₹20,000");
        expect(promptArg).toContain("Remaining Shortfall to Save: ₹0 | Progress: 100%");
    });

    it("getEmergencyFundStatus spills unused surplus when goal target is satisfied by spentAmount", async () => {
        const ef = await getEmergencyFundStatus({
            profile: {
                emergencyFundMonths: 6,
                balance: 100000,
                monthlyIncome: 80000,
                monthlyExpenses: 30000,
                efStrategy: "BALANCED",
            },
            burnData: { burnRate: 30000 } as any,
            goals: [
                {
                    targetAmount: 50000,
                    spentAmount: 50000,
                    currentAmount: 0,
                },
            ],
        });

        // Goal has 50,000 spent against 50,000 target -> needs 0 -> entire balance spills to EF (up to 180k target)
        expect(ef.savedAmount).toBe(100000);
        expect(ef.availableBalance).toBe(0);
    });

    it("getEmergencyFundStatus ignores COMPLETED goals even when under budget", async () => {
        const ef = await getEmergencyFundStatus({
            profile: {
                emergencyFundMonths: 6,
                balance: 100000,
                monthlyIncome: 80000,
                monthlyExpenses: 30000,
                efStrategy: "BALANCED",
            },
            burnData: { burnRate: 30000 } as any,
            goals: [
                {
                    status: "COMPLETED",
                    targetAmount: 50000,
                    spentAmount: 30000,
                    currentAmount: 0,
                },
            ],
        });

        // Under-budget completed goal must NOT reserve the remaining 20,000 -> all 100k spills to EF.
        expect(ef.savedAmount).toBe(100000);
        expect(ef.availableBalance).toBe(0);
    });

    it("queryGoals advisor tool returns completed goals when status=COMPLETED is requested", async () => {
        mockGoalData.completedGoals = [
            {
                id: "goal-done",
                title: "Goa Trip",
                status: "COMPLETED",
                completedAt: new Date("2026-12-19T00:00:00.000Z"),
                targetAmount: 50000,
                spentAmount: 42000,
                resultantTargetAmount: 8000,
                currentAmount: 0,
                priority: 1,
            },
        ];

        const res = await executeAdvisorTool("queryGoals", { status: "COMPLETED" });
        const data = res.data as { goals: Array<Record<string, unknown>> };

        expect(data.goals).toHaveLength(1);
        expect(data.goals[0].id).toBe("goal-done");
        expect(data.goals[0].status).toBe("COMPLETED");
        expect(data.goals[0].isFunded).toBe(true);
        mockGoalData.completedGoals = [];
    });

    it("buildFinancialContext keeps active goalSummary separate from completedGoals", async () => {
        mockGoalData.completedGoals = [
            {
                id: "goal-done",
                title: "Goa Trip",
                status: "COMPLETED",
                completedAt: new Date("2026-12-19T00:00:00.000Z"),
                targetAmount: 50000,
                spentAmount: 42000,
                currency: "INR",
                notes: "Wrapped up!",
            },
        ];

        const ctx = await buildFinancialContext(12);
        expect(ctx.goalSummary.totalGoals).toBe(1);
        expect(ctx.completedGoals).toHaveLength(1);
        expect(ctx.completedGoals[0].varianceAmount).toBe(8000);
        mockGoalData.completedGoals = [];
    });
});

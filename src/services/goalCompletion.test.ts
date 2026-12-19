import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
    goalUpdate: vi.fn(),
    goalFindMany: vi.fn(),
    reconcileGoalSpending: vi.fn(async () => new Map()),
}));

vi.mock("../lib/prisma", () => ({
    prisma: {
        goal: {
            update: mocks.goalUpdate,
            findMany: mocks.goalFindMany,
        },
        aIMemory: { findFirst: vi.fn(async () => null) },
        financialProfile: { findFirst: vi.fn(async () => ({ currency: "INR", balance: 50000, monthlyIncome: 80000, monthlyExpenses: 30000 })) },
        investmentSuggestion: { findFirst: vi.fn(async () => null) },
    },
}));

vi.mock("./goalSpending", () => ({
    reconcileGoalSpending: mocks.reconcileGoalSpending,
}));

vi.mock("./emergencyFund", () => ({
    getEmergencyFundStatus: vi.fn(async () => ({
        isComplete: true,
        targetAmount: 100000,
        savedAmount: 100000,
        availableBalance: 50000,
        monthlyCapacity: 50000,
        availableGoalCapacity: 50000,
        efMonthlyDrip: 0,
        efRatio: 0,
        goalsRatio: 1,
        efStrategy: "BALANCED",
        tier: 3,
        progressPct: 100,
        shortfall: 0,
    })),
}));

vi.mock("./analytics", () => ({
    calculateMonthlySavingsRate: vi.fn(async () => ({ monthlySavings: 50000, currentMonthSavingsRate: 40, savingsRateChange: 0 })),
}));

vi.mock("./investmentEngine", () => ({
    getOrGenerateInvestmentSuggestion: vi.fn(async () => null),
}));

import { updateGoal, listGoals } from "./goals";
import { PATCH } from "../../app/api/goals/[id]/route";

describe("Goal completion lifecycle", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("updateGoal reconciles spending and sets completedAt when completing without zeroing currentAmount", async () => {
        mocks.goalUpdate.mockResolvedValueOnce({ id: "goa-1", status: "COMPLETED" });

        await updateGoal("goa-1", { status: "COMPLETED", notes: "Trip done" });

        expect(mocks.reconcileGoalSpending).toHaveBeenCalledWith(["goa-1"]);
        expect(mocks.goalUpdate).toHaveBeenCalledTimes(1);
        const call = mocks.goalUpdate.mock.calls[0][0];
        expect(call.where).toEqual({ id: "goa-1" });
        expect(call.data.status).toBe("COMPLETED");
        expect(call.data.notes).toBe("Trip done");
        expect(call.data.completedAt).toBeInstanceOf(Date);
        expect("currentAmount" in call.data).toBe(false);
    });

    it("updateGoal clears completedAt when reopening a goal", async () => {
        mocks.goalUpdate.mockResolvedValueOnce({ id: "goa-1", status: "ACTIVE", completedAt: null });

        await updateGoal("goa-1", { status: "ACTIVE" });

        expect(mocks.reconcileGoalSpending).not.toHaveBeenCalled();
        const call = mocks.goalUpdate.mock.calls[0][0];
        expect(call.data).toEqual({ status: "ACTIVE", completedAt: null });
    });

    it("listGoals filters strictly for ACTIVE goals", async () => {
        mocks.goalFindMany.mockResolvedValueOnce([]);

        await listGoals();

        expect(mocks.goalFindMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: "ACTIVE" },
            }),
        );
    });

    it("PATCH /api/goals/[id] rejects invalid status values", async () => {
        const res = await PATCH(
            new Request("http://localhost/api/goals/goa-1", {
                method: "PATCH",
                body: JSON.stringify({ status: "ARCHIVED" }),
            }),
            { params: Promise.resolve({ id: "goa-1" }) },
        );

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error).toContain("ACTIVE or COMPLETED");
    });

    it("PATCH /api/goals/[id] accepts status COMPLETED and optional notes", async () => {
        mocks.goalUpdate.mockResolvedValueOnce({ id: "goa-1", status: "COMPLETED" });

        const res = await PATCH(
            new Request("http://localhost/api/goals/goa-1", {
                method: "PATCH",
                body: JSON.stringify({ status: "COMPLETED", notes: "All settled" }),
            }),
            { params: Promise.resolve({ id: "goa-1" }) },
        );

        expect(res.status).toBe(200);
        expect(mocks.reconcileGoalSpending).toHaveBeenCalledWith(["goa-1"]);
    });
});

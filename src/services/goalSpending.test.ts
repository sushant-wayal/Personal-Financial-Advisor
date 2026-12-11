import { describe, it, expect, vi, beforeEach } from "vitest";
import {
    isEligibleGoalTransaction,
    applyGoalSpending,
    revertGoalSpending,
    handleGoalSpendingTransition,
    reconcileGoalSpending,
} from "./goalSpending";

describe("goalSpending Service", () => {
    describe("isEligibleGoalTransaction", () => {
        it("returns true for debit/expense types", () => {
            expect(isEligibleGoalTransaction("DEBIT")).toBe(true);
            expect(isEligibleGoalTransaction("EXPENSE")).toBe(true);
            expect(isEligibleGoalTransaction("PURCHASE")).toBe(true);
            expect(isEligibleGoalTransaction("PAYMENT")).toBe(true);
            expect(isEligibleGoalTransaction("SUBSCRIPTION")).toBe(true);
            expect(isEligibleGoalTransaction("TRANSFER")).toBe(true);
            expect(isEligibleGoalTransaction(null, "DEBIT")).toBe(true);
            expect(isEligibleGoalTransaction()).toBe(true);
        });

        it("returns false for income/credit types", () => {
            expect(isEligibleGoalTransaction("CREDIT")).toBe(false);
            expect(isEligibleGoalTransaction("SALARY")).toBe(false);
            expect(isEligibleGoalTransaction("REFUND")).toBe(false);
            expect(isEligibleGoalTransaction("INCOME")).toBe(false);
            expect(isEligibleGoalTransaction(null, "CREDIT")).toBe(false);
            expect(isEligibleGoalTransaction("CREDIT", "OTHER")).toBe(false);
        });
    });

    describe("applyGoalSpending", () => {
        it("increments spentAmount without mutating currentAmount or targetAmount", async () => {
            const mockGoal = {
                id: "goal-1",
                currentAmount: 5000,
                targetAmount: 20000,
                spentAmount: 1000,
            };

            const mockFindUnique = vi.fn().mockResolvedValue(mockGoal);
            const mockUpdate = vi.fn().mockResolvedValue({ ...mockGoal, spentAmount: 3000 });

            const mockClient: any = {
                goal: {
                    findUnique: mockFindUnique,
                    update: mockUpdate,
                },
            };

            await applyGoalSpending("goal-1", 2000, mockClient);

            expect(mockFindUnique).toHaveBeenCalledWith({
                where: { id: "goal-1" },
                select: { id: true, spentAmount: true },
            });
            expect(mockUpdate).toHaveBeenCalledWith({
                where: { id: "goal-1" },
                data: {
                    spentAmount: 3000,
                },
            });
        });
    });

    describe("revertGoalSpending", () => {
        it("decrements spentAmount without mutating currentAmount or targetAmount", async () => {
            const mockGoal = {
                id: "goal-1",
                currentAmount: 3000,
                targetAmount: 18000,
                spentAmount: 3000,
            };

            const mockFindUnique = vi.fn().mockResolvedValue(mockGoal);
            const mockUpdate = vi.fn().mockResolvedValue({ ...mockGoal, spentAmount: 1000 });

            const mockClient: any = {
                goal: {
                    findUnique: mockFindUnique,
                    update: mockUpdate,
                },
            };

            await revertGoalSpending("goal-1", 2000, mockClient);

            expect(mockUpdate).toHaveBeenCalledWith({
                where: { id: "goal-1" },
                data: {
                    spentAmount: 1000,
                },
            });
        });

        it("clamps spentAmount to 0 if reverted amount exceeds spentAmount", async () => {
            const mockGoal = {
                id: "goal-1",
                spentAmount: 100,
            };

            const mockFindUnique = vi.fn().mockResolvedValue(mockGoal);
            const mockUpdate = vi.fn().mockResolvedValue({ ...mockGoal, spentAmount: 0 });

            const mockClient: any = {
                goal: {
                    findUnique: mockFindUnique,
                    update: mockUpdate,
                },
            };

            await revertGoalSpending("goal-1", 500, mockClient);

            expect(mockUpdate).toHaveBeenCalledWith({
                where: { id: "goal-1" },
                data: {
                    spentAmount: 0,
                },
            });
        });
    });

    describe("handleGoalSpendingTransition", () => {
        let mockClient: any;
        let mockGoals: Record<string, { id: string; currentAmount: number; targetAmount: number; spentAmount: number }>;

        beforeEach(() => {
            mockGoals = {
                "goal-1": { id: "goal-1", currentAmount: 10000, targetAmount: 50000, spentAmount: 2000 },
                "goal-2": { id: "goal-2", currentAmount: 8000, targetAmount: 30000, spentAmount: 0 },
            };

            mockClient = {
                goal: {
                    findUnique: vi.fn().mockImplementation(({ where }: { where: { id: string } }) => {
                        return Promise.resolve(mockGoals[where.id] ? { ...mockGoals[where.id] } : null);
                    }),
                    update: vi.fn().mockImplementation(({ where, data }: { where: { id: string }; data: any }) => {
                        if (mockGoals[where.id]) {
                            mockGoals[where.id] = { ...mockGoals[where.id], ...data };
                        }
                        return Promise.resolve(mockGoals[where.id]);
                    }),
                },
            };
        });

        it("does nothing when neither old nor new has goal", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: null,
                newGoalId: null,
                oldAmount: 100,
                newAmount: 200,
                oldIsEligible: true,
                newIsEligible: true,
                client: mockClient,
            });

            expect(mockClient.goal.findUnique).not.toHaveBeenCalled();
            expect(mockClient.goal.update).not.toHaveBeenCalled();
        });

        it("applies spending when goal is newly added, preserving currentAmount and targetAmount", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: null,
                newGoalId: "goal-1",
                oldAmount: 1500,
                newAmount: 1500,
                oldIsEligible: true,
                newIsEligible: true,
                client: mockClient,
            });

            expect(mockGoals["goal-1"].spentAmount).toBe(3500);
            expect(mockGoals["goal-1"].currentAmount).toBe(10000);
            expect(mockGoals["goal-1"].targetAmount).toBe(50000);
        });

        it("reverts spending when goal is removed, preserving currentAmount and targetAmount", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: "goal-1",
                newGoalId: null,
                oldAmount: 1500,
                newAmount: 1500,
                oldIsEligible: true,
                newIsEligible: true,
                client: mockClient,
            });

            expect(mockGoals["goal-1"].spentAmount).toBe(500);
            expect(mockGoals["goal-1"].currentAmount).toBe(10000);
            expect(mockGoals["goal-1"].targetAmount).toBe(50000);
        });

        it("reverts spending on old goal and applies on new goal when switched, preserving amounts", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: "goal-1",
                newGoalId: "goal-2",
                oldAmount: 2000,
                newAmount: 2500,
                oldIsEligible: true,
                newIsEligible: true,
                client: mockClient,
            });

            // goal-1 reverted by 2000
            expect(mockGoals["goal-1"].spentAmount).toBe(0);
            expect(mockGoals["goal-1"].currentAmount).toBe(10000);
            expect(mockGoals["goal-1"].targetAmount).toBe(50000);

            // goal-2 applied by 2500
            expect(mockGoals["goal-2"].spentAmount).toBe(2500);
            expect(mockGoals["goal-2"].currentAmount).toBe(8000);
            expect(mockGoals["goal-2"].targetAmount).toBe(30000);
        });

        it("adjusts delta on same goal when amount is increased", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: "goal-1",
                newGoalId: "goal-1",
                oldAmount: 1000,
                newAmount: 1500,
                oldIsEligible: true,
                newIsEligible: true,
                client: mockClient,
            });

            // Delta +500
            expect(mockGoals["goal-1"].spentAmount).toBe(2500);
            expect(mockGoals["goal-1"].currentAmount).toBe(10000);
            expect(mockGoals["goal-1"].targetAmount).toBe(50000);
        });

        it("adjusts delta on same goal when amount is decreased", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: "goal-1",
                newGoalId: "goal-1",
                oldAmount: 1000,
                newAmount: 600,
                oldIsEligible: true,
                newIsEligible: true,
                client: mockClient,
            });

            // Delta -400
            expect(mockGoals["goal-1"].spentAmount).toBe(1600);
            expect(mockGoals["goal-1"].currentAmount).toBe(10000);
            expect(mockGoals["goal-1"].targetAmount).toBe(50000);
        });

        it("reverts goal when transaction type changes from expense to income", async () => {
            await handleGoalSpendingTransition({
                oldGoalId: "goal-1",
                newGoalId: "goal-1",
                oldAmount: 1000,
                newAmount: 1000,
                oldIsEligible: true,
                newIsEligible: false, // became income
                client: mockClient,
            });

            expect(mockGoals["goal-1"].spentAmount).toBe(1000);
            expect(mockGoals["goal-1"].currentAmount).toBe(10000);
            expect(mockGoals["goal-1"].targetAmount).toBe(50000);
        });
    });

    describe("reconcileGoalSpending", () => {
        it("recomputes spentAmount from eligible transactions and heals drifted goal totals", async () => {
            const goals = [
                { id: "goal-1", spentAmount: 9500 },
                { id: "goal-2", spentAmount: 400 },
                { id: "goal-3", spentAmount: 1200 },
            ];
            const transactions = [
                { goalId: "goal-1", amount: 1200.5, type: "DEBIT", transactionType: "DEBIT" },
                { goalId: "goal-1", amount: -299.5, type: "EXPENSE", transactionType: "EXPENSE" },
                { goalId: "goal-1", amount: 5000, type: "CREDIT", transactionType: "CREDIT" },
                { goalId: "goal-3", amount: 1200, type: "DEBIT", transactionType: "OTHER" },
            ];

            const mockUpdate = vi.fn().mockResolvedValue({});
            const mockClient: any = {
                goal: {
                    findMany: vi.fn().mockResolvedValue(goals),
                    update: mockUpdate,
                },
                transaction: {
                    findMany: vi.fn().mockResolvedValue(transactions),
                },
            };

            const result = await reconcileGoalSpending(undefined, mockClient);

            expect(result.get("goal-1")).toBe(1500);
            expect(result.get("goal-2")).toBe(0);
            expect(result.get("goal-3")).toBe(1200);
            expect(mockUpdate).toHaveBeenCalledTimes(2);
            expect(mockUpdate).toHaveBeenCalledWith({
                where: { id: "goal-1" },
                data: { spentAmount: 1500 },
            });
            expect(mockUpdate).toHaveBeenCalledWith({
                where: { id: "goal-2" },
                data: { spentAmount: 0 },
            });
        });

        it("returns empty map without querying when explicit goalIds list is empty", async () => {
            const mockClient: any = {
                goal: { findMany: vi.fn(), update: vi.fn() },
                transaction: { findMany: vi.fn() },
            };

            const result = await reconcileGoalSpending([], mockClient);

            expect(result.size).toBe(0);
            expect(mockClient.goal.findMany).not.toHaveBeenCalled();
            expect(mockClient.transaction.findMany).not.toHaveBeenCalled();
        });
    });
});

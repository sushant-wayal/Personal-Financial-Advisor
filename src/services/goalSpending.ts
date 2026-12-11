import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { CREDIT_TYPES } from "./balance";

type PrismaClientOrTx = PrismaClient | Prisma.TransactionClient;

/**
 * Checks whether a transaction type is eligible to be tagged as spending against a goal.
 * Only debit/expense/spending transactions are eligible. Income/credit transactions are not.
 */
export function isEligibleGoalTransaction(type?: string | null, transactionType?: string | null): boolean {
    const cleanTxType = transactionType?.trim().toUpperCase();
    const cleanType = type?.trim().toUpperCase();
    const raw = (cleanTxType && cleanTxType !== "OTHER" ? cleanTxType : cleanType || cleanTxType || "");
    if (!raw) return true; // Default transaction in the system is debit/expense
    return !CREDIT_TYPES.has(raw);
}

/**
 * Recomputes and persists exact `spentAmount` for the given goals (or all goals if omitted)
 * directly from eligible tagged transactions in the database.
 */
export async function reconcileGoalSpending(
    goalIds?: Array<string | null | undefined>,
    client: PrismaClientOrTx = prisma,
): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    const txModel = (client as Partial<PrismaClient>).transaction;
    const goalModel = (client as Partial<PrismaClient>).goal;
    if (!txModel?.findMany || !goalModel?.findMany || !goalModel?.update) {
        return result;
    }

    const filterIds = goalIds !== undefined
        ? Array.from(new Set(goalIds.map((id) => (typeof id === "string" ? id.trim() : "")).filter(Boolean)))
        : undefined;

    if (filterIds && filterIds.length === 0) {
        return result;
    }

    const [goals, taggedTransactions] = await Promise.all([
        goalModel.findMany({
            where: filterIds ? { id: { in: filterIds } } : undefined,
            select: { id: true, spentAmount: true },
        }),
        txModel.findMany({
            where: filterIds ? { goalId: { in: filterIds } } : { goalId: { not: null } },
            select: { goalId: true, amount: true, type: true, transactionType: true },
        }),
    ]);

    const totals = new Map<string, number>();
    for (const tx of taggedTransactions) {
        if (!tx.goalId) continue;
        if (!isEligibleGoalTransaction(tx.type, tx.transactionType)) continue;
        const nextTotal = (totals.get(tx.goalId) ?? 0) + Math.abs(tx.amount || 0);
        totals.set(tx.goalId, nextTotal);
    }

    for (const goal of goals) {
        const computedSpent = Number((totals.get(goal.id) ?? 0).toFixed(2));
        result.set(goal.id, computedSpent);
        if (Math.abs((goal.spentAmount || 0) - computedSpent) > 0.001) {
            await goalModel.update({
                where: { id: goal.id },
                data: { spentAmount: computedSpent },
            });
        }
    }

    return result;
}

/**
 * Tracks spent amount for a goal.
 * Goal targetAmount and currentAmount are preserved; spentAmount is incremented.
 */
export async function applyGoalSpending(
    goalId: string,
    amount: number,
    client: PrismaClientOrTx = prisma,
): Promise<void> {
    const cleanAmount = Math.abs(amount || 0);
    if (!goalId || cleanAmount <= 0) return;

    const goal = await client.goal.findUnique({
        where: { id: goalId },
        select: { id: true, spentAmount: true },
    });
    if (!goal) return;

    const newSpent = Number(((goal.spentAmount || 0) + cleanAmount).toFixed(2));

    await client.goal.update({
        where: { id: goalId },
        data: {
            spentAmount: newSpent,
        },
    });
}

/**
 * Reverts spent amount from the goal (e.g. on tx delete or goal detachment).
 * Goal targetAmount and currentAmount are preserved; spentAmount is decremented.
 */
export async function revertGoalSpending(
    goalId: string,
    amount: number,
    client: PrismaClientOrTx = prisma,
): Promise<void> {
    const cleanAmount = Math.abs(amount || 0);
    if (!goalId || cleanAmount <= 0) return;

    const goal = await client.goal.findUnique({
        where: { id: goalId },
        select: { id: true, spentAmount: true },
    });
    if (!goal) return;

    const newSpent = Math.max(0, Number(((goal.spentAmount || 0) - cleanAmount).toFixed(2)));

    await client.goal.update({
        where: { id: goalId },
        data: {
            spentAmount: newSpent,
        },
    });
}

export type GoalSpendingTransitionParams = {
    oldGoalId?: string | null;
    newGoalId?: string | null;
    oldAmount: number;
    newAmount: number;
    oldIsEligible: boolean;
    newIsEligible: boolean;
    client?: PrismaClientOrTx;
};

/**
 * Recalibrates goal amounts when a transaction's goal, amount, or eligibility is edited.
 */
export async function handleGoalSpendingTransition({
    oldGoalId,
    newGoalId,
    oldAmount,
    newAmount,
    oldIsEligible,
    newIsEligible,
    client = prisma,
}: GoalSpendingTransitionParams): Promise<void> {
    const effectiveOldGoalId = oldIsEligible && oldGoalId ? oldGoalId.trim() : null;
    const effectiveNewGoalId = newIsEligible && newGoalId ? newGoalId.trim() : null;
    const cleanOldAmount = Math.abs(oldAmount || 0);
    const cleanNewAmount = Math.abs(newAmount || 0);

    // Case 1: Both had no goal attached
    if (!effectiveOldGoalId && !effectiveNewGoalId) {
        return;
    }

    // Case 2: Same goal remained attached
    if (effectiveOldGoalId === effectiveNewGoalId && effectiveOldGoalId) {
        const delta = Number((cleanNewAmount - cleanOldAmount).toFixed(2));
        if (delta === 0) return;

        const goal = await client.goal.findUnique({
            where: { id: effectiveOldGoalId },
            select: { id: true, spentAmount: true },
        });
        if (!goal) return;

        const newSpent = Math.max(0, Number(((goal.spentAmount || 0) + delta).toFixed(2)));

        await client.goal.update({
            where: { id: effectiveOldGoalId },
            data: {
                spentAmount: newSpent,
            },
        });
        return;
    }

    // Case 3: Goal changed, or detached, or attached from none
    if (effectiveOldGoalId) {
        await revertGoalSpending(effectiveOldGoalId, cleanOldAmount, client);
    }
    if (effectiveNewGoalId) {
        await applyGoalSpending(effectiveNewGoalId, cleanNewAmount, client);
    }
}


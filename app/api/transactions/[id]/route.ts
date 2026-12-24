import { NextResponse } from "next/server";
import { prisma } from "../../../../src/lib/prisma";
import { findOrCreateCategory, teachMerchantCategory } from "../../../../src/services/categorizer";
import { getBrokerBalanceImpact, getTransactionImpact, updateBrokerBalanceBy, updateProfileBalanceBy } from "../../../../src/services/balance";
import {
    isEligibleGoalTransaction,
    reconcileGoalSpending,
} from "../../../../src/services/goalSpending";
import { removeEfTxOverrides, setEfTxOverride } from "../../../../src/services/efOverrides";

type UpdateBody = {
    merchant?: string;
    category?: string;
    amount?: number | string;
    timestamp?: string;
    paymentMethod?: string | null;
    bankName?: string | null;
    transactionType?: string;
    goalId?: string | null;
    notes?: string | null;
    efClassification?: string | null;
    efExcludedReason?: string | null;
};

function cleanOptional(value: unknown) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const body = (await req.json()) as UpdateBody;

        const existing = await prisma.transaction.findUnique({ where: { id } });
        if (!existing) {
            return NextResponse.json({ error: "transaction not found" }, { status: 404 });
        }

        const amount = body.amount === undefined ? undefined : Math.abs(Number(body.amount));
        if (amount !== undefined && !Number.isFinite(amount)) {
            return NextResponse.json({ error: "invalid amount" }, { status: 400 });
        }

        const timestamp = body.timestamp ? new Date(body.timestamp) : undefined;
        if (timestamp && Number.isNaN(timestamp.getTime())) {
            return NextResponse.json({ error: "invalid timestamp" }, { status: 400 });
        }

        const category = body.category ? await findOrCreateCategory(body.category) : undefined;
        const transactionType = body.transactionType?.trim().toUpperCase() || undefined;

        const existingEffectiveType = (existing.transactionType && existing.transactionType !== "OTHER")
            ? existing.transactionType
            : existing.type;
        const effectiveType = transactionType || existingEffectiveType || existing.transactionType || existing.type;
        const newEligible = isEligibleGoalTransaction(transactionType || existing.type, effectiveType);

        let nextGoalId: string | null | undefined = undefined;
        if (body.goalId !== undefined) {
            const trimmedGoalId = typeof body.goalId === "string" ? body.goalId.trim() : "";
            nextGoalId = newEligible && trimmedGoalId ? trimmedGoalId : null;
        } else if (!newEligible && existing.goalId) {
            nextGoalId = null;
        }

        if (nextGoalId) {
            const targetGoal = await prisma.goal.findUnique({
                where: { id: nextGoalId },
                select: { id: true },
            });
            if (!targetGoal) {
                return NextResponse.json({ error: "Selected goal not found" }, { status: 400 });
            }
        }

        const oldImpact = getTransactionImpact(existing.amount, existing.type, existing.transactionType);
        const oldBrokerImpact = getBrokerBalanceImpact(existing.amount, existing.type, existing.transactionType);
        const newAmount = amount ?? existing.amount;
        const newType = transactionType || existing.type;
        const newTransactionType = transactionType || existing.transactionType || existing.type;
        const newImpact = getTransactionImpact(newAmount, newType, newTransactionType);
        const newBrokerImpact = getBrokerBalanceImpact(newAmount, newType, newTransactionType);

        const tx = await prisma.$transaction(async (db) => {
            const updated = await db.transaction.update({
                where: { id },
                data: {
                    ...(body.merchant !== undefined ? { merchant: body.merchant.trim() || "Unknown" } : {}),
                    ...(amount !== undefined ? { amount } : {}),
                    ...(timestamp ? { timestamp } : {}),
                    ...(category ? { categoryId: category.id } : {}),
                    ...(transactionType ? { type: transactionType, transactionType } : {}),
                    ...(body.paymentMethod !== undefined ? { paymentMethod: cleanOptional(body.paymentMethod) } : {}),
                    ...(body.bankName !== undefined ? { bankName: cleanOptional(body.bankName) } : {}),
                    ...(nextGoalId !== undefined ? { goalId: nextGoalId } : {}),
                    ...(body.notes !== undefined ? { notes: cleanOptional(body.notes) } : {}),
                    confidence: category ? 0.98 : undefined,
                },
                include: { category: true, goal: { select: { id: true, title: true } } },
            });

            await updateProfileBalanceBy(newImpact - oldImpact, db);
            await updateBrokerBalanceBy(newBrokerImpact - oldBrokerImpact, db);
            await reconcileGoalSpending([existing.goalId, updated.goalId], db);

            return updated;
        });

        if (category) {
            await teachMerchantCategory(tx.merchant, category.name);
        }

        if (body.efClassification !== undefined || body.efExcludedReason !== undefined) {
            await setEfTxOverride(id, {
                classification: body.efClassification ?? "AUTO",
                reason: body.efExcludedReason ?? null,
            });
        }

        return NextResponse.json({ ok: true, transaction: tx });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const existing = await prisma.transaction.findUnique({ where: { id } });
        if (!existing) {
            return NextResponse.json({ error: "transaction not found" }, { status: 404 });
        }

        const impact = getTransactionImpact(existing.amount, existing.type, existing.transactionType);
        const brokerImpact = getBrokerBalanceImpact(existing.amount, existing.type, existing.transactionType);

        await prisma.$transaction(async (db) => {
            await db.transaction.delete({ where: { id } });
            await reconcileGoalSpending([existing.goalId], db);
            await updateProfileBalanceBy(-impact, db);
            await updateBrokerBalanceBy(-brokerImpact, db);
        });

        await removeEfTxOverrides([id]);
        return NextResponse.json({ ok: true });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

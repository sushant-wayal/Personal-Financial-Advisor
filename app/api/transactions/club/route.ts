import { NextResponse } from "next/server";

import { prisma } from "../../../../src/lib/prisma";
import { findOrCreateCategory } from "../../../../src/services/categorizer";
import { getTransactionImpact, CREDIT_TYPES as BALANCE_CREDIT_TYPES, DEBIT_TYPES as BALANCE_DEBIT_TYPES } from "../../../../src/services/balance";
import { isEligibleGoalTransaction, reconcileGoalSpending } from "../../../../src/services/goalSpending";

const CREDIT_TYPES = new Set([...BALANCE_CREDIT_TYPES, "CREDIT CARD DEPOSIT"]);
const DEBIT_TYPES = new Set([...BALANCE_DEBIT_TYPES, "CREDIT CARD PURCHASE"]);

type ClubBody = {
    transactionIds?: unknown;
    merchant?: unknown;
    category?: unknown;
    paymentMethod?: unknown;
    bankName?: unknown;
    transactionType?: unknown;
    goalId?: unknown;
    notes?: unknown;
};

function requiredText(value: unknown) {
    return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown) {
    const valueText = requiredText(value);
    return valueText || null;
}

export async function POST(req: Request) {
    try {
        const body = await req.json() as ClubBody;
        const ids = Array.isArray(body.transactionIds)
            ? Array.from(new Set(body.transactionIds.filter((id): id is string => typeof id === "string" && Boolean(id.trim()))))
            : [];

        if (ids.length < 2) {
            return NextResponse.json({ error: "Select at least two transactions" }, { status: 400 });
        }

        const merchant = requiredText(body.merchant);
        const categoryName = requiredText(body.category);
        const transactionType = requiredText(body.transactionType).toUpperCase();
        const paymentMethod = requiredText(body.paymentMethod);

        if (!merchant || !categoryName || !transactionType || !paymentMethod) {
            return NextResponse.json({ error: "Merchant, category, method, and type are required" }, { status: 400 });
        }

        const selected = await prisma.transaction.findMany({
            where: { id: { in: ids } },
            include: { category: true, goal: { select: { id: true, title: true } } },
        });
        if (selected.length !== ids.length) {
            return NextResponse.json({ error: "One or more selected transactions no longer exist" }, { status: 409 });
        }
        const signedTotal = selected.reduce(
            (total, transaction) => total + getTransactionImpact(transaction.amount, transaction.type, transaction.transactionType),
            0,
        );
        if (Math.abs(signedTotal) < 0.005) {
            return NextResponse.json({ error: "These transactions cancel each other out" }, { status: 400 });
        }
        const eligibleTypes = signedTotal > 0 ? CREDIT_TYPES : DEBIT_TYPES;
        if (!eligibleTypes.has(transactionType)) {
            return NextResponse.json({
                error: signedTotal > 0
                    ? "A positive club requires a credit or income type"
                    : "A negative club requires a debit or expense type",
            }, { status: 400 });
        }

        const latestTimestamp = selected.reduce(
            (latest, transaction) => transaction.timestamp > latest ? transaction.timestamp : latest,
            selected[0].timestamp,
        );
        const category = await findOrCreateCategory(categoryName);
        const sourceIds = Array.from(new Set(selected.flatMap((transaction) => {
            if (!transaction.isClubbed) return [transaction.id];
            try {
                const parsed = JSON.parse(transaction.clubbedSourceIds);
                return Array.isArray(parsed)
                    ? parsed.filter((id): id is string => typeof id === "string" && Boolean(id))
                    : [transaction.id];
            } catch {
                return [transaction.id];
            }
        })));
        const sourceSnapshots = selected.flatMap((transaction) => {
            if (transaction.isClubbed) {
                try {
                    const parsed = JSON.parse(transaction.clubbedSources);
                    if (Array.isArray(parsed) && parsed.length) return parsed;
                } catch {
                    // Fall back to a snapshot of the club when legacy details are unavailable.
                }
            }
            return [{
                id: transaction.id,
                amount: transaction.amount,
                merchant: transaction.merchant,
                timestamp: transaction.timestamp.toISOString(),
                type: transaction.type,
                transactionType: transaction.transactionType,
                paymentMethod: transaction.paymentMethod,
                bankName: transaction.bankName,
                notes: transaction.notes,
                category: transaction.category?.name ?? null,
                goalId: transaction.goalId ?? null,
                goalTitle: transaction.goal?.title ?? null,
                source: transaction.source,
            }];
        });

        const clubEligible = isEligibleGoalTransaction(transactionType, transactionType);
        let clubGoalId: string | null = null;
        if (clubEligible) {
            if (body.goalId !== undefined) {
                const trimmedGoalId = typeof body.goalId === "string" ? body.goalId.trim() : "";
                clubGoalId = trimmedGoalId || null;
            } else {
                const sourceGoalIds = Array.from(new Set(
                    selected.map((transaction) => transaction.goalId).filter((gid): gid is string => Boolean(gid)),
                ));
                if (sourceGoalIds.length === 1) {
                    clubGoalId = sourceGoalIds[0];
                }
            }
        }

        if (clubGoalId) {
            const targetGoal = await prisma.goal.findUnique({ where: { id: clubGoalId }, select: { id: true } });
            if (!targetGoal) {
                return NextResponse.json({ error: "Selected goal not found" }, { status: 400 });
            }
        }

        const affectedGoalIds = Array.from(new Set(
            [...selected.map((transaction) => transaction.goalId), clubGoalId].filter((gid): gid is string => Boolean(gid)),
        ));

        const previousImpact = selected.reduce(
            (total, transaction) => total + getTransactionImpact(transaction.amount, transaction.type, transaction.transactionType),
            0,
        );
        const nextImpact = getTransactionImpact(Math.abs(signedTotal), transactionType, transactionType);

        const clubbed = await prisma.$transaction(async (tx) => {
            await tx.transaction.deleteMany({ where: { id: { in: ids } } });
            const transaction = await tx.transaction.create({
                data: {
                    amount: Math.abs(signedTotal),
                    merchant,
                    categoryId: category.id,
                    paymentMethod,
                    bankName: optionalText(body.bankName),
                    timestamp: latestTimestamp,
                    source: "clubbed",
                    transactionType,
                    type: transactionType,
                    goalId: clubGoalId,
                    notes: optionalText(body.notes),
                    confidence: 1,
                    rawText: "",
                    raw: JSON.stringify({ clubbedSourceIds: sourceIds }),
                    isClubbed: true,
                    clubbedSourceIds: JSON.stringify(sourceIds),
                    clubbedSources: JSON.stringify(sourceSnapshots),
                },
                include: { category: true, goal: { select: { id: true, title: true } } },
            });

            const balanceDelta = nextImpact - previousImpact;
            if (balanceDelta !== 0) {
                await tx.financialProfile.update({
                    where: { id: "default" },
                    data: { balance: { increment: balanceDelta } },
                });
            }

            if (affectedGoalIds.length > 0) {
                await reconcileGoalSpending(affectedGoalIds, tx);
            }

            return transaction;
        });

        return NextResponse.json({ ok: true, transaction: clubbed });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("transaction clubbing failed", { message, error });
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

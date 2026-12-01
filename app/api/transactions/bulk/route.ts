import { NextResponse } from "next/server";
import { prisma } from "../../../../src/lib/prisma";
import { getTransactionsNetImpact, updateProfileBalanceBy } from "../../../../src/services/balance";
import { isEligibleGoalTransaction, revertGoalSpending } from "../../../../src/services/goalSpending";
import { removeEfTxOverrides } from "../../../../src/services/efOverrides";

type BulkDeleteBody = {
    ids?: string[];
    all?: boolean;
};

export async function DELETE(req: Request) {
    try {
        const body = await req.json().catch(() => ({})) as BulkDeleteBody;

        if (body.all) {
            const netImpact = await getTransactionsNetImpact();
            const goalTagged = await prisma.transaction.findMany({
                where: { goalId: { not: null } },
                select: { id: true, goalId: true, amount: true, type: true, transactionType: true },
            });
            const result = await prisma.transaction.deleteMany();
            for (const tx of goalTagged) {
                if (tx.goalId && isEligibleGoalTransaction(tx.type, tx.transactionType)) {
                    await revertGoalSpending(tx.goalId, tx.amount);
                }
            }
            await updateProfileBalanceBy(-netImpact);
            await removeEfTxOverrides(goalTagged.map((t) => t.id));
            return NextResponse.json({ ok: true, deleted: result.count });
        }

        const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === "string" && id.trim()) : [];
        if (!ids.length) {
            return NextResponse.json({ error: "missing transaction ids" }, { status: 400 });
        }

        const toDelete = await prisma.transaction.findMany({
            where: { id: { in: ids } },
            select: { id: true, goalId: true, amount: true, type: true, transactionType: true },
        });
        const netImpact = await getTransactionsNetImpact({ id: { in: ids } });
        const result = await prisma.transaction.deleteMany({ where: { id: { in: ids } } });
        for (const tx of toDelete) {
            if (tx.goalId && isEligibleGoalTransaction(tx.type, tx.transactionType)) {
                await revertGoalSpending(tx.goalId, tx.amount);
            }
        }
        await updateProfileBalanceBy(-netImpact);
        await removeEfTxOverrides(ids);
        return NextResponse.json({ ok: true, deleted: result.count });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

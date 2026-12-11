import { NextResponse } from "next/server";
import { prisma } from "../../../../src/lib/prisma";
import { getTransactionsNetImpact, updateProfileBalanceBy } from "../../../../src/services/balance";
import { reconcileGoalSpending } from "../../../../src/services/goalSpending";
import { removeEfTxOverrides } from "../../../../src/services/efOverrides";

type BulkDeleteBody = {
    ids?: string[];
    all?: boolean;
};

export async function DELETE(req: Request) {
    try {
        const body = await req.json().catch(() => ({})) as BulkDeleteBody;

        if (body.all) {
            const deletedIds = await prisma.$transaction(async (db) => {
                const netImpact = await getTransactionsNetImpact();
                const allTxs = await db.transaction.findMany({
                    select: { id: true },
                });
                await db.transaction.deleteMany();
                await db.goal.updateMany({
                    data: { spentAmount: 0 },
                });
                await updateProfileBalanceBy(-netImpact, db);
                return allTxs.map((t) => t.id);
            });
            await removeEfTxOverrides(deletedIds);
            return NextResponse.json({ ok: true, deleted: deletedIds.length });
        }

        const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === "string" && id.trim()) : [];
        if (!ids.length) {
            return NextResponse.json({ error: "missing transaction ids" }, { status: 400 });
        }

        const deletedCount = await prisma.$transaction(async (db) => {
            const toDelete = await db.transaction.findMany({
                where: { id: { in: ids } },
                select: { id: true, goalId: true },
            });
            const netImpact = await getTransactionsNetImpact({ id: { in: ids } });
            const result = await db.transaction.deleteMany({ where: { id: { in: ids } } });
            const affectedGoalIds = toDelete.map((tx) => tx.goalId).filter((gid): gid is string => Boolean(gid));
            if (affectedGoalIds.length > 0) {
                await reconcileGoalSpending(affectedGoalIds, db);
            }
            await updateProfileBalanceBy(-netImpact, db);
            return result.count;
        });
        await removeEfTxOverrides(ids);
        return NextResponse.json({ ok: true, deleted: deletedCount });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

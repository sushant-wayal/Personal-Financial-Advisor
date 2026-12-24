import { NextResponse } from "next/server";
import { monthlyTrend } from "../../../../src/services/analytics";
import { prisma } from "../../../../src/lib/prisma";

export async function GET(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const range = (searchParams.get("range") || "").toLowerCase();
        const monthsParam = Number(searchParams.get("months"));

        let months = 12;
        if (range === "3m") months = 3;
        else if (range === "6m") months = 6;
        else if (range === "1y" || range === "12m") months = 12;
        else if (range === "all") {
            const earliest = await prisma.transaction.findFirst({
                orderBy: { timestamp: "asc" },
                select: { timestamp: true },
            });
            if (earliest?.timestamp) {
                const start = new Date(earliest.timestamp);
                const now = new Date();
                const span = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth()) + 1;
                months = Math.max(1, Math.min(120, span));
            } else {
                months = 12;
            }
        } else if (Number.isFinite(monthsParam) && monthsParam > 0) {
            months = Math.max(1, Math.min(120, Math.round(monthsParam)));
        }

        const data = await monthlyTrend(months);
        return NextResponse.json({ ok: true, data });
    } catch (e: unknown) {
        return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
}

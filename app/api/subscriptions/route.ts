import { NextResponse } from "next/server";
import { prisma } from "../../../src/lib/prisma";
import { getEfSubPrefs, setEfSubPref } from "../../../src/services/efOverrides";
import { normalizeInterval, toMonthlyEquivalent } from "../../../src/services/recurringCommitments";

export async function GET() {
    try {
        const [subscriptions, prefs] = await Promise.all([
            prisma.subscription.findMany({ orderBy: { merchant: "asc" } }),
            getEfSubPrefs(),
        ]);
        const enriched = subscriptions.map((s) => {
            const pref = prefs[s.id];
            const interval = normalizeInterval(s.interval);
            return {
                ...s,
                interval,
                includeInEf: pref?.includeInEf ?? true,
                isEssential: pref?.isEssential ?? true,
                monthlyEquivalent: Math.round(toMonthlyEquivalent(s.amount, interval)),
            };
        });
        return NextResponse.json({ ok: true, subscriptions: enriched });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

export async function POST(req: Request) {
    try {
        const body = (await req.json()) as {
            merchant?: string;
            amount?: number | string;
            interval?: string;
            nextCharge?: string | null;
            active?: boolean;
            includeInEf?: boolean;
            isEssential?: boolean;
        };
        const merchant = typeof body.merchant === "string" ? body.merchant.trim() : "";
        const amount = Math.abs(Number(body.amount));
        if (!merchant) {
            return NextResponse.json({ error: "merchant is required" }, { status: 400 });
        }
        if (!Number.isFinite(amount) || amount <= 0) {
            return NextResponse.json({ error: "amount must be a positive number" }, { status: 400 });
        }
        const interval = normalizeInterval(body.interval);
        const created = await prisma.subscription.create({
            data: {
                merchant,
                amount,
                interval,
                nextCharge: body.nextCharge ? new Date(String(body.nextCharge)) : null,
                active: typeof body.active === "boolean" ? body.active : true,
            },
        });
        if (typeof body.includeInEf === "boolean" || typeof body.isEssential === "boolean") {
            await setEfSubPref(created.id, {
                includeInEf: typeof body.includeInEf === "boolean" ? body.includeInEf : true,
                isEssential: typeof body.isEssential === "boolean" ? body.isEssential : true,
            });
        }
        return NextResponse.json({
            ok: true,
            subscription: {
                ...created,
                includeInEf: typeof body.includeInEf === "boolean" ? body.includeInEf : true,
                isEssential: typeof body.isEssential === "boolean" ? body.isEssential : true,
                monthlyEquivalent: Math.round(toMonthlyEquivalent(created.amount, interval)),
            },
        });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

export async function PATCH(req: Request) {
    try {
        const body = (await req.json()) as {
            id?: string;
            data?: {
                merchant?: string;
                amount?: number | string;
                interval?: string;
                nextCharge?: string | null;
                active?: boolean;
                includeInEf?: boolean;
                isEssential?: boolean;
            };
        };
        const id = String(body.id);
        const data = body.data || {};
        const parsedAmount = data.amount !== undefined ? Math.abs(Number(data.amount)) : undefined;
        if (parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
            return NextResponse.json({ error: "amount must be a positive number" }, { status: 400 });
        }
        const nextInterval = data.interval ? normalizeInterval(data.interval) : undefined;
        const updated = await prisma.subscription.update({
            where: { id },
            data: {
                merchant: data.merchant ? String(data.merchant).trim() : undefined,
                amount: parsedAmount,
                interval: nextInterval,
                nextCharge: data.nextCharge ? new Date(String(data.nextCharge)) : undefined,
                active: typeof data.active === "boolean" ? data.active : undefined,
            },
        });
        if (typeof data.includeInEf === "boolean" || typeof data.isEssential === "boolean") {
            await setEfSubPref(id, {
                includeInEf: data.includeInEf,
                isEssential: data.isEssential,
            });
        }
        const prefs = await getEfSubPrefs();
        const pref = prefs[id];
        const interval = normalizeInterval(updated.interval);
        return NextResponse.json({
            ok: true,
            subscription: {
                ...updated,
                interval,
                includeInEf: pref?.includeInEf ?? true,
                isEssential: pref?.isEssential ?? true,
                monthlyEquivalent: Math.round(toMonthlyEquivalent(updated.amount, interval)),
            },
        });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

export async function DELETE(req: Request) {
    try {
        const body = await req.json();
        const id = String(body.id);
        await prisma.subscription.delete({ where: { id } });
        return NextResponse.json({ ok: true });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

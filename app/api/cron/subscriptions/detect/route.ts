import { NextResponse } from "next/server";
import { detectSubscriptions } from "../../../../../src/services/subscriptionDetector";

export const maxDuration = 60;

export async function GET(request: Request) {
    try {
        const authHeader = request.headers.get("authorization");
        const cronSecret = process.env.CRON_SECRET;

        if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
            if (process.env.NODE_ENV !== "development") {
                return NextResponse.json({ ok: false, error: "Unauthorized cron request" }, { status: 401 });
            }
        }

        const detected = await detectSubscriptions();
        return NextResponse.json({
            ok: true,
            detectedCount: detected.length,
            detected: detected.map((d) => ({
                id: d.id,
                merchant: d.merchant,
                amount: d.amount,
                interval: d.interval,
                nextCharge: d.nextCharge,
            })),
            timestamp: new Date().toISOString(),
        });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        console.error("[cron/subscriptions/detect] Error:", e);
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
}

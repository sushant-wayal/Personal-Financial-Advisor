import { prisma } from "../lib/prisma";
import { calculateEmergencyFundBurnRate } from "./efBurnRate";
import { getEfSubPrefs } from "./efOverrides";
import { intervalToDays, normalizeCommitmentKey, normalizeInterval } from "./recurringCommitments";

function isSameCalendarDay(a: Date | null | undefined, b: Date): boolean {
    if (!a) return false;
    const da = new Date(a);
    return (
        da.getUTCFullYear() === b.getUTCFullYear() &&
        da.getUTCMonth() === b.getUTCMonth() &&
        da.getUTCDate() === b.getUTCDate()
    );
}

export async function detectSubscriptions() {
    const [breakdown, existingSubs, subPrefs] = await Promise.all([
        calculateEmergencyFundBurnRate(),
        prisma.subscription.findMany(),
        getEfSubPrefs(),
    ]);

    const existingByKey = new Map<string, (typeof existingSubs)[number]>();
    for (const sub of existingSubs) {
        const key = normalizeCommitmentKey(sub.merchant);
        if (key && key !== "unknown" && !existingByKey.has(key)) {
            existingByKey.set(key, sub);
        }
    }

    let hasRentCommitment = breakdown.recurringItems.some(
        (item) => item.source === "confirmed" && item.category.toLowerCase() === "rent",
    );

    const detected: Array<Awaited<ReturnType<typeof prisma.subscription.create>>> = [];

    for (const item of breakdown.recurringItems) {
        if (item.source === "confirmed") continue;

        const key = item.merchantKey || normalizeCommitmentKey(item.merchant);
        if (!key || key === "unknown") continue;

        const nextAmount = Math.round(item.amount);
        if (!Number.isFinite(nextAmount) || nextAmount <= 0) continue;

        const nextCharge = new Date(item.lastSeen);
        if (Number.isNaN(nextCharge.getTime())) continue;
        nextCharge.setDate(nextCharge.getDate() + Math.round(intervalToDays(item.interval)));

        const existing = existingByKey.get(key);

        if (existing) {
            // Never silently reactivate paused or EF-excluded subscriptions.
            if (!existing.active) continue;
            if (subPrefs[existing.id]?.includeInEf === false) continue;

            const changed =
                Math.round(existing.amount) !== nextAmount ||
                normalizeInterval(existing.interval) !== item.interval ||
                !isSameCalendarDay(existing.nextCharge, nextCharge);

            if (!changed) continue;

            const updated = await prisma.subscription.update({
                where: { id: existing.id },
                data: {
                    amount: nextAmount,
                    interval: item.interval,
                    nextCharge,
                },
            });
            detected.push(updated);
        } else {
            // Avoid auto-creating a duplicate Rent row when a confirmed or newly created Rent commitment exists.
            if (item.category.toLowerCase() === "rent" && hasRentCommitment) continue;

            const created = await prisma.subscription.create({
                data: {
                    merchant: item.merchant,
                    amount: nextAmount,
                    interval: item.interval,
                    nextCharge,
                    active: true,
                },
            });
            existingByKey.set(key, created);
            if (item.category.toLowerCase() === "rent") {
                hasRentCommitment = true;
            }
            detected.push(created);
        }
    }

    return detected;
}

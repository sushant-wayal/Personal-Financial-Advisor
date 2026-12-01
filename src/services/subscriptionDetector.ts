import { prisma } from "../lib/prisma";
import { calculateEmergencyFundBurnRate } from "./efBurnRate";
import { intervalToDays } from "./recurringCommitments";

export async function detectSubscriptions() {
    const breakdown = await calculateEmergencyFundBurnRate();
    const detected: Array<Awaited<ReturnType<typeof prisma.subscription.create>>> = [];

    for (const item of breakdown.recurringItems) {
        if (item.source === "confirmed") continue;

        const existing = await prisma.subscription.findFirst({
            where: { merchant: { equals: item.merchant, mode: "insensitive" } },
        });

        const nextCharge = new Date(item.lastSeen);
        const cadenceDays = Math.round(intervalToDays(item.interval));
        nextCharge.setDate(nextCharge.getDate() + cadenceDays);

        if (existing) {
            const updated = await prisma.subscription.update({
                where: { id: existing.id },
                data: {
                    amount: Math.round(item.amount),
                    interval: item.interval,
                    nextCharge,
                    active: true,
                },
            });
            detected.push(updated);
        } else {
            const created = await prisma.subscription.create({
                data: {
                    merchant: item.merchant,
                    amount: Math.round(item.amount),
                    interval: item.interval,
                    nextCharge,
                    active: true,
                },
            });
            detected.push(created);
        }
    }

    return detected;
}

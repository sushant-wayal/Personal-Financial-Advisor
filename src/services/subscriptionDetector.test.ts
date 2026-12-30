import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockFindMany, mockCreate, mockUpdate, mockCalcBurn, mockGetSubPrefs } = vi.hoisted(() => ({
    mockFindMany: vi.fn(),
    mockCreate: vi.fn(),
    mockUpdate: vi.fn(),
    mockCalcBurn: vi.fn(),
    mockGetSubPrefs: vi.fn(),
}));

vi.mock("../lib/prisma", () => ({
    prisma: {
        subscription: {
            findMany: mockFindMany,
            create: mockCreate,
            update: mockUpdate,
        },
    },
}));

vi.mock("./efBurnRate", () => ({
    calculateEmergencyFundBurnRate: mockCalcBurn,
}));

vi.mock("./efOverrides", () => ({
    getEfSubPrefs: mockGetSubPrefs,
}));

import { detectSubscriptions } from "./subscriptionDetector";

describe("detectSubscriptions safeguards", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetSubPrefs.mockResolvedValue({});
        mockFindMany.mockResolvedValue([]);
        mockCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "new-1", ...data }));
        mockUpdate.mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
            id: where.id,
            ...data,
        }));
    });

    it("creates a new detected subscription and skips confirmed items", async () => {
        mockCalcBurn.mockResolvedValue({
            recurringItems: [
                {
                    id: "sub:1",
                    merchant: "Netflix",
                    merchantKey: "netflix",
                    category: "Subscription",
                    interval: "monthly",
                    amount: 649,
                    source: "confirmed",
                    lastSeen: "2026-12-01T00:00:00.000Z",
                },
                {
                    id: "det:kots",
                    merchant: "Kots Jour",
                    merchantKey: "kots jour",
                    category: "Rent",
                    interval: "monthly",
                    amount: 20561,
                    source: "detected",
                    lastSeen: "2026-12-28T00:00:00.000Z",
                },
            ],
        });

        const res = await detectSubscriptions();
        expect(res).toHaveLength(1);
        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    merchant: "Kots Jour",
                    amount: 20561,
                    interval: "monthly",
                    active: true,
                }),
            }),
        );
    });

    it("never reactivates paused or EF-excluded subscriptions", async () => {
        mockFindMany.mockResolvedValue([
            {
                id: "sub-paused",
                merchant: "Cult Fit",
                amount: 1500,
                interval: "monthly",
                nextCharge: new Date("2026-12-01T00:00:00.000Z"),
                active: false,
            },
            {
                id: "sub-excl",
                merchant: "Spotify",
                amount: 119,
                interval: "monthly",
                nextCharge: new Date("2026-12-01T00:00:00.000Z"),
                active: true,
            },
        ]);
        mockGetSubPrefs.mockResolvedValue({
            "sub-excl": { includeInEf: false },
        });
        mockCalcBurn.mockResolvedValue({
            recurringItems: [
                {
                    id: "det:cult",
                    merchant: "cult fit",
                    merchantKey: "cult fit",
                    category: "Bills",
                    interval: "monthly",
                    amount: 1500,
                    source: "detected",
                    lastSeen: "2026-12-15T00:00:00.000Z",
                },
                {
                    id: "det:spotify",
                    merchant: "Spotify",
                    merchantKey: "spotify",
                    category: "Subscription",
                    interval: "monthly",
                    amount: 119,
                    source: "detected",
                    lastSeen: "2026-12-15T00:00:00.000Z",
                },
            ],
        });

        const res = await detectSubscriptions();
        expect(res).toHaveLength(0);
        expect(mockCreate).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it("does not duplicate Rent when a confirmed Rent commitment exists under a renamed merchant", async () => {
        mockCalcBurn.mockResolvedValue({
            recurringItems: [
                {
                    id: "sub:flat",
                    merchant: "My Flat Rent",
                    merchantKey: "my flat rent",
                    category: "Rent",
                    interval: "monthly",
                    amount: 20561,
                    source: "confirmed",
                    lastSeen: "2026-12-28T00:00:00.000Z",
                },
                {
                    id: "det:kots",
                    merchant: "Kots Jour",
                    merchantKey: "kots jour",
                    category: "Rent",
                    interval: "monthly",
                    amount: 20561,
                    source: "detected",
                    lastSeen: "2026-12-28T00:00:00.000Z",
                },
            ],
        });

        const res = await detectSubscriptions();
        expect(res).toHaveLength(0);
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it("skips updating active matching subscriptions when amount, interval, and nextCharge day are unchanged", async () => {
        const nextCharge = new Date("2026-12-28T00:00:00.000Z");
        nextCharge.setDate(nextCharge.getDate() + 30);

        mockFindMany.mockResolvedValue([
            {
                id: "sub-kots",
                merchant: "Kots jour",
                amount: 20561,
                interval: "monthly",
                nextCharge,
                active: true,
            },
        ]);
        mockCalcBurn.mockResolvedValue({
            recurringItems: [
                {
                    id: "det:kots",
                    merchant: "Kots Jour",
                    merchantKey: "kots jour",
                    category: "Rent",
                    interval: "monthly",
                    amount: 20561,
                    source: "detected",
                    lastSeen: "2026-12-28T00:00:00.000Z",
                },
            ],
        });

        const res = await detectSubscriptions();
        expect(res).toHaveLength(0);
        expect(mockUpdate).not.toHaveBeenCalled();
        expect(mockCreate).not.toHaveBeenCalled();
    });
});

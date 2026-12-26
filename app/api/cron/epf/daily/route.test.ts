import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = vi.hoisted(() => ({
    ePFAccount: {
        findMany: vi.fn(),
        update: vi.fn(),
    },
    aIMemory: {
        findFirst: vi.fn(),
        create: vi.fn(),
    },
}));

vi.mock("@/src/lib/prisma", () => ({
    default: mockPrisma,
    prisma: mockPrisma,
}));

import { GET } from "./route";

function makeRequest(secret = "test-secret") {
    return new Request("http://localhost/api/cron/epf/daily", {
        headers: { authorization: `Bearer ${secret}` },
    });
}

describe("GET /api/cron/epf/daily", () => {
    const origSecret = process.env.CRON_SECRET;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        process.env.CRON_SECRET = "test-secret";
        mockPrisma.ePFAccount.update.mockResolvedValue({});
        mockPrisma.aIMemory.create.mockResolvedValue({});
    });

    afterEach(() => {
        vi.useRealTimers();
        process.env.CRON_SECRET = origSecret;
    });

    it("rejects unauthorized requests", async () => {
        const res = await GET(makeRequest("wrong"));
        expect(res.status).toBe(401);
    });

    it("accrues monthly interest separately in YEARLY mode on credit day", async () => {
        vi.setSystemTime(new Date("2026-06-15T06:00:00Z"));
        mockPrisma.ePFAccount.findMany.mockResolvedValueOnce([
            {
                id: "epf_1",
                currentBalance: 100000,
                monthlyEmployeeContribution: 5000,
                monthlyEmployerContribution: 5000,
                epfCreditDay: 15,
                interestCreditFrequency: "YEARLY",
                annualInterestCreditDate: "03-31",
                accruedInterest: 1000,
                currentInterestRate: 8.25,
                lastInterestRateFetchDate: new Date("2026-04-02T00:00:00Z"),
                currentWorth: 100000,
            },
        ]);
        mockPrisma.aIMemory.findFirst.mockResolvedValue(null);

        const res = await GET(makeRequest());
        expect(res.status).toBe(200);
        // Balance gets only contribution (100000 + 10000); accrued interest gets 1000 + 687.50
        expect(mockPrisma.ePFAccount.update).toHaveBeenCalledWith({
            where: { id: "epf_1" },
            data: expect.objectContaining({
                currentBalance: 110000,
                currentWorth: 110000,
                accruedInterest: 1687.5,
            }),
        });
        expect(mockPrisma.aIMemory.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ key: "cron:epf:accrual:epf_1:2026-6" }),
            }),
        );
    });

    it("accrues then compounds on annualInterestCreditDate when both fall on the same day", async () => {
        vi.setSystemTime(new Date("2026-03-31T06:00:00Z"));
        mockPrisma.ePFAccount.findMany.mockResolvedValueOnce([
            {
                id: "epf_1",
                currentBalance: 100000,
                monthlyEmployeeContribution: 5000,
                monthlyEmployerContribution: 5000,
                epfCreditDay: 31,
                interestCreditFrequency: "YEARLY",
                annualInterestCreditDate: "03-31",
                accruedInterest: 2000,
                currentInterestRate: 8.25,
                lastInterestRateFetchDate: new Date("2026-01-05T00:00:00Z"),
                currentWorth: 100000,
            },
        ]);
        mockPrisma.aIMemory.findFirst.mockResolvedValue(null);

        const res = await GET(makeRequest());
        expect(res.status).toBe(200);
        // 100000 + 10000 contrib + (2000 prior accrued + 687.50 March accrual) = 112687.5
        expect(mockPrisma.ePFAccount.update).toHaveBeenCalledWith({
            where: { id: "epf_1" },
            data: expect.objectContaining({
                currentBalance: 112687.5,
                currentWorth: 112687.5,
                accruedInterest: 0,
            }),
        });
    });

    it("folds accrued interest and credits monthly interest in MONTHLY mode", async () => {
        vi.setSystemTime(new Date("2026-06-15T06:00:00Z"));
        mockPrisma.ePFAccount.findMany.mockResolvedValueOnce([
            {
                id: "epf_1",
                currentBalance: 200000,
                monthlyEmployeeContribution: 3000,
                monthlyEmployerContribution: 3000,
                epfCreditDay: 15,
                interestCreditFrequency: "MONTHLY",
                annualInterestCreditDate: "03-31",
                accruedInterest: 1500,
                currentInterestRate: 8.25,
                lastInterestRateFetchDate: new Date("2026-04-02T00:00:00Z"),
                currentWorth: 200000,
            },
        ]);
        mockPrisma.aIMemory.findFirst.mockResolvedValue(null);

        const res = await GET(makeRequest());
        expect(res.status).toBe(200);
        // 200000 + 1500 folded = 201500; interest = 1385.31; + 6000 contrib = 208885.31
        expect(mockPrisma.ePFAccount.update).toHaveBeenCalledWith({
            where: { id: "epf_1" },
            data: expect.objectContaining({
                currentBalance: 208885.31,
                currentWorth: 208885.31,
                accruedInterest: 0,
            }),
        });
        expect(mockPrisma.aIMemory.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ key: "cron:epf:interest:epf_1:2026-6" }),
            }),
        );
    });

    it("does not double-count interest when switching modes mid-month", async () => {
        vi.setSystemTime(new Date("2026-06-20T06:00:00Z"));
        mockPrisma.ePFAccount.findMany.mockResolvedValueOnce([
            {
                id: "epf_1",
                currentBalance: 100687.5,
                monthlyEmployeeContribution: 5000,
                monthlyEmployerContribution: 5000,
                epfCreditDay: 20,
                interestCreditFrequency: "YEARLY",
                annualInterestCreditDate: "03-31",
                accruedInterest: 0,
                currentInterestRate: 8.25,
                lastInterestRateFetchDate: new Date("2026-04-02T00:00:00Z"),
                currentWorth: 100687.5,
            },
        ]);
        mockPrisma.aIMemory.findFirst
            .mockResolvedValueOnce({ key: "cron:epf:interest:epf_1:2026-6" }) // cross-mode guard hit
            .mockResolvedValueOnce({ key: "cron:epf:contrib:epf_1:2026-6" });

        const res = await GET(makeRequest());
        expect(res.status).toBe(200);
        expect(mockPrisma.aIMemory.findFirst).toHaveBeenCalledWith({
            where: { key: { in: ["cron:epf:interest:epf_1:2026-6", "cron:epf:accrual:epf_1:2026-6"] } },
        });
        expect(mockPrisma.ePFAccount.update).not.toHaveBeenCalled();
        expect(mockPrisma.aIMemory.create).not.toHaveBeenCalled();
    });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    ePFAccount: {
        create: vi.fn(),
        update: vi.fn(),
    },
}));

vi.mock("@/src/lib/prisma", () => ({
    prisma: mockPrisma,
}));

import { GET } from "./route";
import { POST } from "./[type]/route";
import { PUT } from "./[type]/[id]/route";

describe("Networth EPF API routes", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("GET /api/networth selects all EPF fields and returns them intact", async () => {
        const epfRow = {
            id: "epf_1",
            currentBalance: 250000,
            monthlyEmployeeContribution: 12000,
            monthlyEmployerContribution: 12000,
            setupDate: "2024-04-01T00:00:00",
            epfCreditDay: 15,
            currentInterestRate: 8.25,
            currentWorth: 250000,
        };

        mockPrisma.$queryRaw.mockResolvedValueOnce([
            {
                data: {
                    epf: [epfRow],
                    balance: 50000,
                    brokerBalance: 22.9,
                },
            },
        ]);

        const res = await GET();
        const body = await res.json();

        const sqlStrings = mockPrisma.$queryRaw.mock.calls[0][0] as TemplateStringsArray;
        const sqlText = sqlStrings.join(" ");
        expect(sqlText).toContain('SELECT * FROM "EPFAccount"');
        expect(sqlText).toContain('FROM "Stock" WHERE "currentQuantity" > 0');
        expect(sqlText).toContain('"brokerBalance"');
        expect(body.assets.ePFAccount).toEqual([epfRow]);
        expect(body.assets["Broker Balance"][0].currentWorth).toBe(22.9);
        expect(body.totals.assets).toBe(300022.9);
    });

    it("POST /api/networth/ePFAccount persists all fields and syncs currentWorth", async () => {
        const payload = {
            currentBalance: 100000,
            monthlyEmployeeContribution: 5000,
            monthlyEmployerContribution: 5000,
            setupDate: "2025-01-10T00:00:00.000Z",
            epfCreditDay: 10,
            currentInterestRate: 8.25,
        };
        mockPrisma.ePFAccount.create.mockResolvedValueOnce({ id: "epf_1", ...payload, currentWorth: 100000 });

        const req = new NextRequest("http://localhost/api/networth/ePFAccount", {
            method: "POST",
            body: JSON.stringify(payload),
        });

        const res = await POST(req, { params: Promise.resolve({ type: "ePFAccount" }) });
        expect(res.status).toBe(200);
        expect(mockPrisma.ePFAccount.create).toHaveBeenCalledWith({
            data: { ...payload, currentWorth: 100000 },
        });
    });

    it("PUT /api/networth/ePFAccount/[id] updates all fields and syncs currentWorth", async () => {
        const payload = {
            currentBalance: 125000,
            monthlyEmployeeContribution: 6000,
            monthlyEmployerContribution: 6000,
            epfCreditDay: 20,
            currentInterestRate: 8.25,
        };
        mockPrisma.ePFAccount.update.mockResolvedValueOnce({ id: "epf_1", ...payload, currentWorth: 125000 });

        const req = new NextRequest("http://localhost/api/networth/ePFAccount/epf_1", {
            method: "PUT",
            body: JSON.stringify(payload),
        });

        const res = await PUT(req, { params: Promise.resolve({ type: "ePFAccount", id: "epf_1" }) });
        expect(res.status).toBe(200);
        expect(mockPrisma.ePFAccount.update).toHaveBeenCalledWith({
            where: { id: "epf_1" },
            data: { ...payload, currentWorth: 125000 },
        });
    });

    it("normalizes valid interestCreditFrequency and rejects invalid values", async () => {
        const validPayload = {
            currentBalance: 100000,
            monthlyEmployeeContribution: 5000,
            monthlyEmployerContribution: 5000,
            epfCreditDay: 15,
            interestCreditFrequency: "monthly",
            annualInterestCreditDate: "03-31",
        };
        mockPrisma.ePFAccount.create.mockResolvedValueOnce({ id: "epf_2", ...validPayload, interestCreditFrequency: "MONTHLY", currentWorth: 100000 });

        const okRes = await POST(
            new NextRequest("http://localhost/api/networth/ePFAccount", {
                method: "POST",
                body: JSON.stringify(validPayload),
            }),
            { params: Promise.resolve({ type: "ePFAccount" }) },
        );
        expect(okRes.status).toBe(200);
        expect(mockPrisma.ePFAccount.create).toHaveBeenCalledWith({
            data: { ...validPayload, interestCreditFrequency: "MONTHLY", currentWorth: 100000 },
        });

        const badFreqRes = await PUT(
            new NextRequest("http://localhost/api/networth/ePFAccount/epf_1", {
                method: "PUT",
                body: JSON.stringify({ interestCreditFrequency: "QUARTERLY" }),
            }),
            { params: Promise.resolve({ type: "ePFAccount", id: "epf_1" }) },
        );
        expect(badFreqRes.status).toBe(400);
        expect(mockPrisma.ePFAccount.update).not.toHaveBeenCalled();

        const badDateRes = await POST(
            new NextRequest("http://localhost/api/networth/ePFAccount", {
                method: "POST",
                body: JSON.stringify({ annualInterestCreditDate: "02-30" }),
            }),
            { params: Promise.resolve({ type: "ePFAccount" }) },
        );
        expect(badDateRes.status).toBe(400);
    });
});

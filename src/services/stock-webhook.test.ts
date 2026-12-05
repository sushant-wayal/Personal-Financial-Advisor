import { describe, it, expect, beforeEach, vi } from "vitest";
import { ingestStockEmailAlert } from "./stock-webhook.service";

interface MockStockRecord {
    id: string;
    symbol: string;
    exchange: string;
    currentQuantity: number;
    currentPrice: number | null;
    currentWorth: number | null;
    avgBuyPrice: number | null;
    investedAmount: number | null;
    processedMessageIds: string[];
}

interface MockRecItem {
    id: string;
    symbol: string;
    type: string;
    status: string;
    detail: string;
}

let mockStocks: MockStockRecord[] = [];
let mockRecItems: MockRecItem[] = [];

vi.mock("../lib/prisma", () => ({
    prisma: {
        stock: {
            findMany: vi.fn().mockImplementation(() => Promise.resolve(mockStocks.map((s) => ({ ...s })))),
            update: vi.fn().mockImplementation((args: { where: { id: string }; data: Partial<MockStockRecord> }) => {
                const idx = mockStocks.findIndex((s) => s.id === args.where.id);
                if (idx !== -1) {
                    mockStocks[idx] = { ...mockStocks[idx], ...args.data };
                    return Promise.resolve(mockStocks[idx]);
                }
                return Promise.resolve(null);
            }),
        },
        stockRecommendationItem: {
            findMany: vi.fn().mockImplementation((args?: { where?: { symbol?: { equals?: string }; type?: string; status?: { not?: string } } }) => {
                const targetSymbol = args?.where?.symbol?.equals?.toUpperCase();
                const targetType = args?.where?.type;
                const excludeStatus = args?.where?.status?.not;
                return Promise.resolve(
                    mockRecItems.filter((item) => {
                        if (targetSymbol && item.symbol.toUpperCase() !== targetSymbol) return false;
                        if (targetType && item.type !== targetType) return false;
                        if (excludeStatus && item.status === excludeStatus) return false;
                        return true;
                    }),
                );
            }),
            update: vi.fn().mockImplementation((args: { where: { id: string }; data: Partial<MockRecItem> }) => {
                const idx = mockRecItems.findIndex((item) => item.id === args.where.id);
                if (idx !== -1) {
                    mockRecItems[idx] = { ...mockRecItems[idx], ...args.data };
                    return Promise.resolve(mockRecItems[idx]);
                }
                return Promise.resolve(null);
            }),
        },
    },
}));

describe("Stock Email & Depository Ingestion", () => {
    beforeEach(() => {
        mockStocks = [
            {
                id: "stk_eternal",
                symbol: "ETERNAL",
                exchange: "NSE",
                currentQuantity: 2,
                currentPrice: 340,
                currentWorth: 680,
                avgBuyPrice: 343,
                investedAmount: 686,
                processedMessageIds: [],
            },
            {
                id: "stk_hal",
                symbol: "HAL",
                exchange: "NSE",
                currentQuantity: 5,
                currentPrice: 4000,
                currentWorth: 20000,
                avgBuyPrice: 3900,
                investedAmount: 19500,
                processedMessageIds: [],
            },
        ];

        mockRecItems = [
            {
                id: "rec_sell_eternal",
                symbol: "ETERNAL",
                type: "SELL",
                status: "PENDING",
                detail: JSON.stringify({ type: "SELL", symbol: "ETERNAL", sellQuantity: 2 }),
            },
        ];
    });

    it("processes CDSL equity Debit email, zeroes out holding, and marks SELL recommendation as SOLD", async () => {
        const cdslEquityEmail = `Dear MR. SUSHANT SUNDAR WAYAL,
Following is/are the list of transactions for your Demat account ending with *91842623
Sr. No.
Company Name
ISIN
Quantity
Debit / Credit
Date and Time
1
ETERNAL LIMITED#EQUITY SHARES
INE758T01015
2
Debit
05/12/2026 19:45:10
For further queries, please contact your Depository Participant [DP].
Central Depository Services (India) Ltd`;

        const res = await ingestStockEmailAlert({
            messageId: "msg_cdsl_sell_1",
            content: cdslEquityEmail,
            subject: "CDSL Transaction Alert",
            fromHeader: "services@cdslindia.co.in",
        });

        expect(res.ok).toBe(true);
        expect(res.processedCount).toBe(1);
        expect(res.updatedCount).toBe(1);
        expect(res.stocks[0]).toMatchObject({
            symbol: "ETERNAL",
            isin: "INE758T01015",
            type: "SELL",
            quantity: 2,
            newQuantity: 0,
            action: "UPDATED",
        });

        expect(mockStocks[0].currentQuantity).toBe(0);
        expect(mockStocks[0].currentWorth).toBe(0);
        expect(mockStocks[0].investedAmount).toBe(0);
        expect(mockRecItems[0].status).toBe("SOLD");

        // Re-processing same messageId should be deduplicated
        const repeatRes = await ingestStockEmailAlert({
            messageId: "msg_cdsl_sell_1",
            content: cdslEquityEmail,
            fromHeader: "services@cdslindia.co.in",
        });
        expect(repeatRes.skippedCount).toBe(1);
        expect(repeatRes.updatedCount).toBe(0);
        expect(mockStocks[0].currentQuantity).toBe(0);
    });

    it("handles partial sells from broker confirmation without false substring symbol matches", async () => {
        // Contains "shall" (which contains "hal") — must NOT match HAL, only ETERNAL
        const brokerEmail = `Trade confirmation: You sold 1 shares of ETERNAL on NSE. We shall send your contract note shortly.`;

        const res = await ingestStockEmailAlert({
            messageId: "msg_broker_sell_1",
            content: brokerEmail,
            fromHeader: "noreply@groww.in",
        });

        expect(res.ok).toBe(true);
        expect(res.updatedCount).toBe(1);
        expect(res.stocks[0]).toMatchObject({
            symbol: "ETERNAL",
            type: "SELL",
            quantity: 1,
            newQuantity: 1,
            action: "UPDATED",
        });

        // Partial sell should keep remaining worth/invested proportional and keep HAL untouched
        expect(mockStocks[0].currentQuantity).toBe(1);
        expect(mockStocks[0].currentWorth).toBe(340);
        expect(mockStocks[0].investedAmount).toBe(343);
        expect(mockStocks[1].currentQuantity).toBe(5);
        // Partial exit leaves SELL pending for remaining 1 share
        expect(mockRecItems[0].status).toBe("PENDING");
    });

    it("parses single-line HTML-extracted CDSL equity email format accurately", async () => {
        const htmlCollapsedCdslEmail =
            "Dear MR. SUSHANT SUNDAR WAYAL, Following is/are the list of transactions for your Demat account ending with *91842623 Sr. No. Company Name ISIN Quantity Debit / Credit Date and Time 1 ETERNAL LIMITED # EQUITY SHARES INE758T01015 2.000 Debit 07/12/2026 11:04:26 For further queries, please contact your Depository Participant [DP] with whom you hold your demat account. Yours Truly, Central Depository Services (India) Ltd";

        const res = await ingestStockEmailAlert({
            messageId: "msg_cdsl_html_sell_1",
            content: htmlCollapsedCdslEmail,
            subject: "Transactions In Your Demat Account",
            fromHeader: "services@cdslindia.co.in",
        });

        expect(res.ok).toBe(true);
        expect(res.updatedCount).toBe(1);
        expect(res.stocks[0]).toMatchObject({
            symbol: "ETERNAL",
            isin: "INE758T01015",
            type: "SELL",
            quantity: 2,
            newQuantity: 0,
            action: "UPDATED",
        });
        expect(mockStocks[0].currentQuantity).toBe(0);
        expect(mockRecItems[0].status).toBe("SOLD");
    });
});

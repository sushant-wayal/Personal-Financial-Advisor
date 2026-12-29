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
    investedAt?: Date | null;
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
            findMany: vi.fn().mockImplementation((args?: { where?: { symbol?: { equals?: string }; type?: string; status?: string | { not?: string } } }) => {
                const targetSymbol = args?.where?.symbol?.equals?.toUpperCase();
                const targetType = args?.where?.type;
                const statusFilter = args?.where?.status;
                return Promise.resolve(
                    mockRecItems.filter((item) => {
                        if (targetSymbol && item.symbol.toUpperCase() !== targetSymbol) return false;
                        if (targetType && item.type !== targetType) return false;
                        if (typeof statusFilter === "string" && item.status !== statusFilter) return false;
                        if (statusFilter && typeof statusFilter === "object" && statusFilter.not && item.status === statusFilter.not) return false;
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

    it("skips CDSL credit and broker buy emails when BUY signal was already recorded", async () => {
        mockRecItems.push({
            id: "rec_buy_eternal",
            symbol: "ETERNAL",
            type: "BUY",
            status: "INVESTED",
            investedAt: new Date("2026-12-04T10:00:00Z"),
            detail: JSON.stringify({ type: "BUY", symbol: "ETERNAL", quantity: 2 }),
        });

        const brokerBuyRes = await ingestStockEmailAlert({
            messageId: "msg_broker_buy_dup",
            content: "Trade confirmation: You bought 2 shares of ETERNAL on NSE.",
            fromHeader: "noreply@groww.in",
            timestamp: new Date("2026-12-04T11:00:00Z"),
        });

        expect(brokerBuyRes.updatedCount).toBe(0);
        expect(brokerBuyRes.skippedCount).toBe(1);
        expect(brokerBuyRes.stocks[0].action).toBe("SKIPPED");
        expect(mockStocks[0].currentQuantity).toBe(2);

        const cdslCreditEmail = `Dear MR. SUSHANT SUNDAR WAYAL,
Following is/are the list of transactions for your Demat account ending with *91842623
1
ETERNAL LIMITED#EQUITY SHARES
INE758T01015
2
Credit
05/12/2026 19:45:10
Central Depository Services (India) Ltd`;

        const cdslBuyRes = await ingestStockEmailAlert({
            messageId: "msg_cdsl_buy_dup",
            content: cdslCreditEmail,
            subject: "CDSL Transaction Alert",
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T19:45:10Z"),
        });

        expect(cdslBuyRes.updatedCount).toBe(0);
        expect(cdslBuyRes.skippedCount).toBe(1);
        expect(cdslBuyRes.stocks[0].action).toBe("SKIPPED");
        expect(mockStocks[0].currentQuantity).toBe(2);
    });

    it("deduplicates CDSL credit against an earlier broker buy email without a recorded signal", async () => {
        const brokerBuyRes = await ingestStockEmailAlert({
            messageId: "msg_broker_direct_buy",
            content: "Trade confirmation: You bought 3 shares of HAL on NSE.",
            fromHeader: "noreply@zerodha.com",
            timestamp: new Date("2026-12-04T10:00:00Z"),
        });

        expect(brokerBuyRes.updatedCount).toBe(1);
        expect(mockStocks[1].currentQuantity).toBe(8);

        const cdslCreditEmail = `Dear Investor,
Following is/are the list of transactions for your Demat account ending with *91842623
1
HAL#EQUITY SHARES
INE066F01020
3
Credit
05/12/2026 18:00:00
Central Depository Services (India) Ltd`;

        const cdslBuyRes = await ingestStockEmailAlert({
            messageId: "msg_cdsl_direct_buy",
            content: cdslCreditEmail,
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T18:00:00Z"),
        });

        expect(cdslBuyRes.updatedCount).toBe(0);
        expect(cdslBuyRes.skippedCount).toBe(1);
        expect(mockStocks[1].currentQuantity).toBe(8);
    });

    it("still credits an unrelated CDSL buy with a different quantity", async () => {
        mockRecItems.push({
            id: "rec_buy_eternal_2",
            symbol: "ETERNAL",
            type: "BUY",
            status: "INVESTED",
            investedAt: new Date("2026-12-04T10:00:00Z"),
            detail: JSON.stringify({ type: "BUY", symbol: "ETERNAL", quantity: 2 }),
        });

        const cdslCreditEmail = `Dear Investor,
Following is/are the list of transactions for your Demat account ending with *91842623
1
ETERNAL LIMITED#EQUITY SHARES
INE758T01015
5
Credit
05/12/2026 19:45:10
Central Depository Services (India) Ltd`;

        const res = await ingestStockEmailAlert({
            messageId: "msg_cdsl_buy_different_qty",
            content: cdslCreditEmail,
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T19:45:10Z"),
        });

        expect(res.updatedCount).toBe(1);
        expect(mockStocks[0].currentQuantity).toBe(7);
    });

    it("skips CDSL debit and broker sell emails when SELL was already recorded manually (full or partial)", async () => {
        const recordedAtMs = Date.parse("2026-12-04T10:00:00Z");
        mockStocks[1].currentQuantity = 3; // Was 5, 2 sold manually
        mockStocks[1].processedMessageIds = [`trade:manual:SELL:2:${recordedAtMs}`];

        const brokerSellRes = await ingestStockEmailAlert({
            messageId: "msg_broker_sell_manual_dup",
            content: "Trade confirmation: You sold 2 shares of HAL on NSE.",
            fromHeader: "noreply@groww.in",
            timestamp: new Date("2026-12-04T11:00:00Z"),
        });

        expect(brokerSellRes.updatedCount).toBe(0);
        expect(brokerSellRes.skippedCount).toBe(1);
        expect(mockStocks[1].currentQuantity).toBe(3);

        const cdslDebitEmail = `Dear Investor,
Following is/are the list of transactions for your Demat account ending with *91842623
1
HAL#EQUITY SHARES
INE066F01020
2
Debit
05/12/2026 18:00:00
Central Depository Services (India) Ltd`;

        const cdslSellRes = await ingestStockEmailAlert({
            messageId: "msg_cdsl_sell_manual_dup",
            content: cdslDebitEmail,
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T18:00:00Z"),
        });

        expect(cdslSellRes.updatedCount).toBe(0);
        expect(cdslSellRes.skippedCount).toBe(1);
        expect(mockStocks[1].currentQuantity).toBe(3);
    });

    it("skips CDSL debit email matching a SOLD recommendation item without a manual marker", async () => {
        mockRecItems.push({
            id: "rec_sold_hal",
            symbol: "HAL",
            type: "SELL",
            status: "SOLD",
            detail: JSON.stringify({
                type: "SELL",
                symbol: "HAL",
                soldQuantity: 2,
                soldAt: "2026-12-04T10:00:00Z",
            }),
        });

        const cdslDebitEmail = `Dear Investor,
Following is/are the list of transactions for your Demat account ending with *91842623
1
HAL#EQUITY SHARES
INE066F01020
2
Debit
05/12/2026 18:00:00
Central Depository Services (India) Ltd`;

        const res = await ingestStockEmailAlert({
            messageId: "msg_cdsl_sell_rec_dup",
            content: cdslDebitEmail,
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T18:00:00Z"),
        });

        expect(res.updatedCount).toBe(0);
        expect(res.skippedCount).toBe(1);
        expect(mockStocks[1].currentQuantity).toBe(5);
    });

    it("consumes each recorded signal at most once per email source so a second same-quantity trade still credits", async () => {
        mockRecItems.push({
            id: "rec_buy_eternal_once",
            symbol: "ETERNAL",
            type: "BUY",
            status: "INVESTED",
            investedAt: new Date("2026-12-04T10:00:00Z"),
            detail: JSON.stringify({ type: "BUY", symbol: "ETERNAL", quantity: 2 }),
        });

        // 1st broker email consumes the signal for source "broker" -> skipped
        const firstBroker = await ingestStockEmailAlert({
            messageId: "msg_broker_buy_1",
            content: "Trade confirmation: You bought 2 shares of ETERNAL on NSE.",
            fromHeader: "noreply@groww.in",
            timestamp: new Date("2026-12-04T11:00:00Z"),
        });
        expect(firstBroker.skippedCount).toBe(1);
        expect(mockStocks[0].currentQuantity).toBe(2);

        // 2nd broker email (different messageId, real second trade of same qty) -> credited!
        const secondBroker = await ingestStockEmailAlert({
            messageId: "msg_broker_buy_2",
            content: "Trade confirmation: You bought 2 shares of ETERNAL on NSE.",
            fromHeader: "noreply@groww.in",
            timestamp: new Date("2026-12-04T14:00:00Z"),
        });
        expect(secondBroker.updatedCount).toBe(1);
        expect(mockStocks[0].currentQuantity).toBe(4);

        // 1st CDSL email consumes the signal for source "depository" -> skipped
        const cdslCredit1 = await ingestStockEmailAlert({
            messageId: "msg_cdsl_buy_1",
            content: "Dear Investor, Demat account *91842623\n1\nETERNAL LIMITED#EQUITY SHARES\nINE758T01015\n2\nCredit\n05/12/2026 18:00:00\nCentral Depository Services (India) Ltd",
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T18:00:00Z"),
        });
        expect(cdslCredit1.skippedCount).toBe(1);
        expect(mockStocks[0].currentQuantity).toBe(4);

        // 2nd CDSL email matches the 2nd broker email's trade marker -> skipped (no double credit!)
        const cdslCredit2 = await ingestStockEmailAlert({
            messageId: "msg_cdsl_buy_2",
            content: "Dear Investor, Demat account *91842623\n1\nETERNAL LIMITED#EQUITY SHARES\nINE758T01015\n2\nCredit\n05/12/2026 19:00:00\nCentral Depository Services (India) Ltd",
            fromHeader: "services@cdslindia.co.in",
            timestamp: new Date("2026-12-05T19:00:00Z"),
        });
        expect(cdslCredit2.skippedCount).toBe(1);
        expect(mockStocks[0].currentQuantity).toBe(4);
    });
});

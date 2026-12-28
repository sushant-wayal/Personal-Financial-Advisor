import { withGmailAuth, fetchGmailMessage, extractEmailBody, getHeaderValue, searchGmailMessages } from "./gmail";
import { prisma } from "../lib/prisma";
import { parseDepositoryEmail } from "./depository-parser";
import { markStockRecommendationsSold } from "./stockRecommendations";
import { notifyDepositorySync } from "./proactiveIntelligence/evaluators";

export interface IngestStockEmailInput {
    messageId?: string;
    content: string;
    subject?: string;
    fromHeader?: string | null;
    timestamp?: Date;
}

export interface IngestStockEmailResult {
    ok: boolean;
    processedCount: number;
    updatedCount: number;
    skippedCount: number;
    stocks: Array<{
        symbol: string;
        isin?: string;
        type: "BUY" | "SELL";
        quantity: number;
        newQuantity: number;
        action: "UPDATED" | "SKIPPED";
    }>;
}

const SYMBOL_ALIASES: Record<string, string[]> = {
    ETERNAL: ["zomato", "eternal"],
    TCS: ["tata consultancy services"],
    SBIN: ["state bank of india"],
    "M&M": ["mahindra and mahindra", "mahindra & mahindra"],
    SUNPHARMA: ["sun pharmaceutical"],
    HINDUNILVR: ["hindustan unilever"],
    BHARTIARTL: ["bharti airtel"],
    EICHERMOT: ["eicher motors"],
    HEROMOTOCO: ["hero motocorp"],
    INDUSINDBK: ["indusind bank"],
    KOTAKBANK: ["kotak mahindra bank"],
    HDFCBANK: ["hdfc bank"],
    ICICIBANK: ["icici bank"],
    AXISBANK: ["axis bank"],
    BAJFINANCE: ["bajaj finance"],
    BAJAJFINSV: ["bajaj finserv"],
    "BAJAJ-AUTO": ["bajaj auto"],
    TATAMOTORS: ["tata motors"],
    TATASTEEL: ["tata steel"],
    TATACONSUM: ["tata consumer"],
    TATAPOWER: ["tata power"],
    ULTRACEMCO: ["ultratech cement"],
    ASIANPAINT: ["asian paints"],
    DRREDDY: ["dr reddy", "dr. reddy"],
    APOLLOHOSP: ["apollo hospitals"],
    POWERGRID: ["power grid"],
};

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeForSymbolMatch(text: string): string {
    return text.replace(/[#/_.,()]+/g, " ").replace(/\s+/g, " ").trim();
}

export function isBrokerStockSender(fromHeader?: string | null): boolean {
    if (!fromHeader) return false;
    const lower = fromHeader.toLowerCase();
    return (
        lower.includes("zerodha") ||
        lower.includes("groww") ||
        lower.includes("upstox") ||
        lower.includes("angel") ||
        lower.includes("dhan") ||
        lower.includes("fyers") ||
        lower.includes("icicidirect") ||
        lower.includes("hdfcsec") ||
        lower.includes("kotaksecurities")
    );
}

function matchesStockSymbol<T extends { symbol: string }>(stock: T, text: string): boolean {
    const normalized = normalizeForSymbolMatch(text);
    if (!normalized) return false;

    const upperSymbol = stock.symbol.toUpperCase().trim();
    const boundaryPattern = new RegExp(`(?:^|\\s)${escapeRegex(upperSymbol)}(?:$|\\s)`, "i");
    if (boundaryPattern.test(normalized)) {
        return true;
    }

    const aliases = SYMBOL_ALIASES[upperSymbol];
    if (aliases) {
        const lowerNormalized = normalized.toLowerCase();
        return aliases.some((alias) => lowerNormalized.includes(alias));
    }

    return false;
}

function findMatchingStock<T extends { symbol: string }>(
    stocks: T[],
    primaryText: string,
    fallbackText?: string,
): T | undefined {
    const directMatch = stocks.find((s) => matchesStockSymbol(s, primaryText));
    if (directMatch) return directMatch;

    if (fallbackText) {
        return stocks.find((s) => matchesStockSymbol(s, fallbackText));
    }

    return undefined;
}

function hasProcessedMessage(processedIds: string[] | undefined, messageId: string | undefined, keys: string[]): boolean {
    if (!messageId || !Array.isArray(processedIds)) return false;
    return keys.some((k) => processedIds.includes(k));
}

function extractBrokerTradeType(text: string): "BUY" | "SELL" | null {
    // Check explicit sell indicators before buy to avoid false positives in generic footers
    if (/\b(sold|sell\s+order|type\s*[:\-]\s*sell|side\s*[:\-]\s*sell|action\s*[:\-]\s*sell)\b/i.test(text)) {
        return "SELL";
    }
    if (/\b(bought|buy\s+order|type\s*[:\-]\s*buy|side\s*[:\-]\s*buy|action\s*[:\-]\s*buy)\b/i.test(text)) {
        return "BUY";
    }
    const hasBuy = /\bbuy\b/i.test(text);
    const hasSell = /\bsell\b/i.test(text);
    if (hasSell && !hasBuy) return "SELL";
    if (hasBuy && !hasSell) return "BUY";
    return null;
}

function extractBrokerQuantity(text: string): number | null {
    const qtyMatch =
        text.match(/(?:qty|quantity|shares)[\s:]+([0-9]+(?:\.[0-9]+)?)/i) ||
        text.match(/(?:bought|sold)\s+([0-9]+(?:\.[0-9]+)?)\s+(?:shares|qty|units)/i) ||
        text.match(/\b([0-9]+(?:\.[0-9]+)?)\s+(?:shares|qty)\b/i);

    if (!qtyMatch?.[1]) return null;
    const qty = parseFloat(qtyMatch[1]);
    return Number.isFinite(qty) && qty > 0 ? qty : null;
}

async function applyStockEmailUpdate(params: {
    stock: {
        id: string;
        symbol: string;
        currentQuantity: number;
        currentPrice: number | null;
        currentWorth: number | null;
        avgBuyPrice: number | null;
        investedAmount: number | null;
        processedMessageIds: string[];
    };
    type: "BUY" | "SELL";
    quantity: number;
    effectiveMessageId?: string;
}) {
    const { stock, type, quantity, effectiveMessageId } = params;
    const isSell = type === "SELL";
    const updatedQty = isSell
        ? Math.max(0, stock.currentQuantity - quantity)
        : stock.currentQuantity + quantity;

    const updatedWorth = updatedQty === 0
        ? 0
        : (stock.currentPrice != null ? Number((updatedQty * stock.currentPrice).toFixed(2)) : stock.currentWorth);

    const avgBuy = stock.avgBuyPrice ?? null;
    const updatedInvested = updatedQty === 0
        ? 0
        : (avgBuy != null && avgBuy > 0 ? Number((updatedQty * avgBuy).toFixed(2)) : stock.investedAmount);

    const updatedMessageIds = effectiveMessageId
        ? [...(stock.processedMessageIds || []), effectiveMessageId].slice(-20)
        : (stock.processedMessageIds || []);

    console.info(`[stock-webhook] Updating quantity for ${stock.symbol}: ${stock.currentQuantity} -> ${updatedQty} (${type} ${quantity})`);

    await prisma.stock.update({
        where: { id: stock.id },
        data: {
            currentQuantity: updatedQty,
            currentWorth: updatedWorth,
            investedAmount: updatedInvested,
            processedMessageIds: updatedMessageIds,
        },
    });

    if (isSell) {
        await markStockRecommendationsSold({
            symbol: stock.symbol,
            remainingQuantity: updatedQty,
            soldQuantity: quantity,
        }).catch((err) => {
            console.warn(`[stock-webhook] Failed to reconcile SELL recommendations for ${stock.symbol}:`, err);
        });
    }

    return updatedQty;
}

/**
 * Ingest a depository (CDSL/NSDL) or broker email alert for equity stock buys/sells.
 */
export async function ingestStockEmailAlert(input: IngestStockEmailInput): Promise<IngestStockEmailResult> {
    const result: IngestStockEmailResult = {
        ok: true,
        processedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        stocks: [],
    };

    const fullText = [input.subject, input.content].filter(Boolean).join("\n");
    if (!fullText.trim()) return result;

    const stocks = await prisma.stock.findMany();
    if (stocks.length === 0) return result;

    // 1. Depository path (CDSL / NSDL email with INE... ISINs)
    const parsed = parseDepositoryEmail(input.content);
    if (parsed.isDepositoryAlert && parsed.items.length > 0) {
        for (const item of parsed.items) {
            if (item.assetType !== "EQUITY" && !item.isin.startsWith("INE")) {
                continue;
            }

            const matchedStock = findMatchingStock(stocks, item.companyName);
            if (!matchedStock) {
                console.info(`[stock-webhook] No held stock matched equity item ${item.companyName} (${item.isin})`);
                continue;
            }

            result.processedCount++;
            const effectiveMsgId = input.messageId ? `${input.messageId}:${item.isin}` : undefined;
            const dedupKeys = input.messageId
                ? [input.messageId, `${input.messageId}:${item.isin}`, `${input.messageId}:${matchedStock.symbol}`]
                : [];

            if (hasProcessedMessage(matchedStock.processedMessageIds, input.messageId, dedupKeys)) {
                console.info(`[stock-webhook] Stock ${matchedStock.symbol} (${item.isin}) in message ${input.messageId} already processed`);
                result.skippedCount++;
                result.stocks.push({
                    symbol: matchedStock.symbol,
                    isin: item.isin,
                    type: item.type,
                    quantity: item.quantity,
                    newQuantity: matchedStock.currentQuantity,
                    action: "SKIPPED",
                });
                continue;
            }

            const newQty = await applyStockEmailUpdate({
                stock: matchedStock,
                type: item.type,
                quantity: item.quantity,
                effectiveMessageId: effectiveMsgId,
            });
            // Keep in-memory copy fresh if multiple items in same email touch same symbol
            matchedStock.currentQuantity = newQty;
            if (effectiveMsgId) {
                matchedStock.processedMessageIds = [...(matchedStock.processedMessageIds || []), effectiveMsgId].slice(-20);
            }

            result.updatedCount++;
            result.stocks.push({
                symbol: matchedStock.symbol,
                isin: item.isin,
                type: item.type,
                quantity: item.quantity,
                newQuantity: newQty,
                action: "UPDATED",
            });
        }

        if (result.updatedCount > 0) {
            const updatedItems = result.stocks
                .filter((s) => s.action === "UPDATED")
                .map((s) => ({ label: s.symbol, action: s.type, units: s.quantity }));
            await notifyDepositorySync({ kind: "STOCK", items: updatedItems }).catch((err) => {
                console.warn("[stock-webhook] sync notification notice:", err);
            });
        }

        return result;
    }

    // 2. Fallback: Broker trade confirmation / contract note emails (Zerodha, Groww, Upstox, Angel, etc.)
    const isTradeEmail = /(?:contract note|trade confirmation|order executed|bought|sold|sell order|buy order)/i.test(fullText);
    if (!isTradeEmail) {
        return result;
    }

    const tradeType = extractBrokerTradeType(fullText);
    const qty = extractBrokerQuantity(fullText);
    if (!tradeType || !qty) {
        return result;
    }

    const matchedStock = findMatchingStock(stocks, fullText);
    if (!matchedStock) {
        return result;
    }

    result.processedCount++;
    const effectiveMsgId = input.messageId ? `${input.messageId}:${matchedStock.symbol}` : undefined;
    const dedupKeys = input.messageId ? [input.messageId, `${input.messageId}:${matchedStock.symbol}`] : [];

    if (hasProcessedMessage(matchedStock.processedMessageIds, input.messageId, dedupKeys)) {
        console.info(`[stock-webhook] Message ${input.messageId} already processed for ${matchedStock.symbol}`);
        result.skippedCount++;
        result.stocks.push({
            symbol: matchedStock.symbol,
            type: tradeType,
            quantity: qty,
            newQuantity: matchedStock.currentQuantity,
            action: "SKIPPED",
        });
        return result;
    }

    const newQty = await applyStockEmailUpdate({
        stock: matchedStock,
        type: tradeType,
        quantity: qty,
        effectiveMessageId: effectiveMsgId,
    });

    result.updatedCount++;
    result.stocks.push({
        symbol: matchedStock.symbol,
        type: tradeType,
        quantity: qty,
        newQuantity: newQty,
        action: "UPDATED",
    });

    await notifyDepositorySync({
        kind: "STOCK",
        items: [{ label: matchedStock.symbol, action: tradeType, units: qty }],
    }).catch((err) => {
        console.warn("[stock-webhook] sync notification notice:", err);
    });

    return result;
}

export async function handleStockWebhookPush(rawBody?: unknown) {
    console.info("[stock-webhook] received push", rawBody);

    let processedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    await withGmailAuth(async (accessToken) => {
        const query =
            '("contract note" OR "trade confirmation" OR "bought" OR "sold" OR "Debit" OR "Credit" OR "Demat") ' +
            "(from:services@cdslindia.co.in OR from:cdslindia OR from:nsdl.co.in OR from:zerodha OR from:groww OR from:upstox OR from:angel) " +
            "newer_than:2d";
        const messages = await searchGmailMessages(accessToken, query, 30);
        console.info(`[stock-webhook] found ${messages.length} potential stock messages in Gmail`);

        for (const msg of messages) {
            if (!msg.id) continue;

            const fullMsg = await fetchGmailMessage(accessToken, msg.id);
            const content = extractEmailBody(fullMsg.payload) || fullMsg.snippet || "";
            const subject = getHeaderValue(fullMsg.payload, "Subject") || "";
            const fromHeader = getHeaderValue(fullMsg.payload, "From");
            if (!content && !subject) continue;

            const res = await ingestStockEmailAlert({
                messageId: msg.id,
                content,
                subject,
                fromHeader,
                timestamp: fullMsg.internalDate ? new Date(Number(fullMsg.internalDate)) : undefined,
            });

            processedCount += res.processedCount;
            updatedCount += res.updatedCount;
            skippedCount += res.skippedCount;
        }
    });

    return { ok: true, processedCount, updatedCount, skippedCount };
}

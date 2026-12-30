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

const RECONCILE_WINDOW_BEFORE_MS = 24 * 60 * 60 * 1000;
const RECONCILE_WINDOW_AFTER_MS = 5 * 24 * 60 * 60 * 1000;
const CROSS_SOURCE_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;
const MAX_PROCESSED_IDS = 40;

type StockEmailSource = "depository" | "broker";
type TradeMarkerSource = StockEmailSource | "manual";

function hasProcessedMessage(processedIds: string[] | undefined, messageId: string | undefined, keys: string[]): boolean {
    if (!messageId || !Array.isArray(processedIds)) return false;
    return keys.some((k) => processedIds.includes(k));
}

function formatTradeMarker(
    source: TradeMarkerSource,
    type: "BUY" | "SELL",
    quantity: number,
    eventTimeMs: number,
    consumedSources: string[] = [],
): string {
    return `trade:${source}:${type}:${quantity}:${eventTimeMs}:${consumedSources.join(",")}`;
}

function parseTradeMarker(entry: string): {
    markerSource: string;
    markerType: string;
    markerQty: number;
    markerTime: number;
    consumedSources: string[];
} | null {
    if (!entry.startsWith("trade:")) return null;
    const parts = entry.split(":");
    if (parts.length !== 5 && parts.length !== 6) return null;
    const [, markerSource, markerType, markerQtyRaw, markerTimeRaw, consumedRaw = ""] = parts;
    const markerQty = Number(markerQtyRaw);
    const markerTime = Number(markerTimeRaw);
    if (!Number.isFinite(markerQty) || !Number.isFinite(markerTime)) return null;
    const consumedSources = consumedRaw ? consumedRaw.split(",").filter(Boolean) : [];
    return { markerSource, markerType, markerQty, markerTime, consumedSources };
}

async function consumeDuplicateTradeMarker(
    stock: { id: string; processedMessageIds: string[] },
    source: StockEmailSource,
    type: "BUY" | "SELL",
    quantity: number,
    eventTimeMs: number,
    effectiveMessageId: string | undefined,
): Promise<boolean> {
    const ids = Array.isArray(stock.processedMessageIds) ? [...stock.processedMessageIds] : [];
    const matchIdx = ids.findIndex((entry) => {
        const parsed = parseTradeMarker(entry);
        if (!parsed) return false;
        if (parsed.markerSource === source || parsed.markerType !== type) return false;
        if (parsed.consumedSources.includes(source)) return false;
        if (Math.abs(parsed.markerQty - quantity) >= 1e-6) return false;
        if (parsed.markerSource === "manual") {
            return eventTimeMs >= parsed.markerTime - RECONCILE_WINDOW_BEFORE_MS
                && eventTimeMs <= parsed.markerTime + RECONCILE_WINDOW_AFTER_MS;
        }
        return Math.abs(eventTimeMs - parsed.markerTime) <= CROSS_SOURCE_WINDOW_MS;
    });

    if (matchIdx === -1) return false;

    const parsed = parseTradeMarker(ids[matchIdx]);
    if (parsed) {
        ids[matchIdx] = formatTradeMarker(
            parsed.markerSource as TradeMarkerSource,
            type,
            parsed.markerQty,
            parsed.markerTime,
            [...parsed.consumedSources, source],
        );
    }
    if (effectiveMessageId && !ids.includes(effectiveMessageId)) {
        ids.push(effectiveMessageId);
    }
    const updatedMessageIds = ids.slice(-MAX_PROCESSED_IDS);
    await prisma.stock.update({
        where: { id: stock.id },
        data: { processedMessageIds: updatedMessageIds },
    });
    stock.processedMessageIds = updatedMessageIds;
    return true;
}

async function consumeMatchingRecordedSignal(
    symbol: string,
    source: StockEmailSource,
    type: "BUY" | "SELL",
    quantity: number,
    eventTimeMs: number,
): Promise<boolean> {
    const recItemModel = (prisma as unknown as { stockRecommendationItem?: typeof prisma.stockRecommendationItem }).stockRecommendationItem;
    if (!recItemModel) return false;

    const targetStatus = type === "BUY" ? "INVESTED" : "SOLD";
    const items = await recItemModel.findMany({
        where: {
            symbol: { equals: symbol, mode: "insensitive" },
            type,
            status: targetStatus,
        },
    });

    for (const item of items) {
        let detail: Record<string, unknown> = {};
        try {
            detail = JSON.parse(item.detail || "{}");
        } catch {
            detail = {};
        }

        const reconciledSources = Array.isArray(detail.reconciledSources)
            ? detail.reconciledSources.filter((s): s is string => typeof s === "string")
            : [];
        if (reconciledSources.includes(source)) continue;

        const itemQty = type === "BUY"
            ? Number(detail.quantity ?? 1)
            : Number(detail.soldQuantity ?? detail.sellQuantity ?? 0);
        if (!Number.isFinite(itemQty) || itemQty <= 0 || Math.abs(itemQty - quantity) >= 1e-6) continue;

        const recordedAt = type === "BUY"
            ? (item.investedAt ? new Date(item.investedAt).getTime() : (detail.investedAt ? Date.parse(String(detail.investedAt)) : NaN))
            : (detail.soldAt ? Date.parse(String(detail.soldAt)) : NaN);
        if (!Number.isFinite(recordedAt)) continue;

        if (eventTimeMs >= recordedAt - RECONCILE_WINDOW_BEFORE_MS && eventTimeMs <= recordedAt + RECONCILE_WINDOW_AFTER_MS) {
            await recItemModel.update({
                where: { id: item.id },
                data: {
                    detail: JSON.stringify({
                        ...detail,
                        reconciledSources: [...reconciledSources, source],
                    }),
                },
            });
            return true;
        }
    }

    return false;
}

async function reconcileEmailTrade(params: {
    stock: { id: string; symbol: string; processedMessageIds: string[] };
    source: StockEmailSource;
    type: "BUY" | "SELL";
    quantity: number;
    eventTimeMs: number;
    effectiveMessageId?: string;
}): Promise<string | null> {
    const { stock, source, type, quantity, eventTimeMs, effectiveMessageId } = params;

    if (await consumeMatchingRecordedSignal(stock.symbol, source, type, quantity, eventTimeMs)) {
        await recordProcessedMessageId(stock, effectiveMessageId);
        return `already recorded via ${type.toLowerCase()} signal`;
    }

    if (await consumeDuplicateTradeMarker(stock, source, type, quantity, eventTimeMs, effectiveMessageId)) {
        return "already recorded via another source";
    }

    return null;
}

async function recordProcessedMessageId(
    stock: { id: string; processedMessageIds: string[] },
    effectiveMessageId: string | undefined,
): Promise<void> {
    if (!effectiveMessageId || stock.processedMessageIds.includes(effectiveMessageId)) return;
    const updatedMessageIds = [...stock.processedMessageIds, effectiveMessageId].slice(-MAX_PROCESSED_IDS);
    await prisma.stock.update({
        where: { id: stock.id },
        data: { processedMessageIds: updatedMessageIds },
    });
    stock.processedMessageIds = updatedMessageIds;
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
    tradeMarker?: string;
}) {
    const { stock, type, quantity, effectiveMessageId, tradeMarker } = params;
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

    const newEntries = [effectiveMessageId, tradeMarker].filter((v): v is string => Boolean(v));
    const updatedMessageIds = newEntries.length > 0
        ? [...(stock.processedMessageIds || []), ...newEntries].slice(-MAX_PROCESSED_IDS)
        : (stock.processedMessageIds || []);

    console.info(`[stock-webhook] Updating quantity for ${stock.symbol}: ${stock.currentQuantity} -> ${updatedQty} (${type} ${quantity})`);

    const isReopening = !isSell && stock.currentQuantity <= 0 && updatedQty > 0;
    const isClosed = isSell && updatedQty === 0;
    await prisma.stock.update({
        where: { id: stock.id },
        data: {
            currentQuantity: updatedQty,
            currentWorth: updatedWorth,
            investedAmount: updatedInvested,
            ...(isReopening ? { setupDate: new Date() } : isClosed ? { setupDate: null } : {}),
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

            const eventTimeMs = item.timestamp?.getTime() ?? input.timestamp?.getTime() ?? Date.now();
            const skipReason = await reconcileEmailTrade({
                stock: matchedStock,
                source: "depository",
                type: item.type,
                quantity: item.quantity,
                eventTimeMs,
                effectiveMessageId: effectiveMsgId,
            });
            if (skipReason) {
                console.info(`[stock-webhook] Skipping ${matchedStock.symbol} ${item.type} ${item.quantity} (${skipReason})`);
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

            const tradeMarker = formatTradeMarker("depository", item.type, item.quantity, eventTimeMs);
            const newQty = await applyStockEmailUpdate({
                stock: matchedStock,
                type: item.type,
                quantity: item.quantity,
                effectiveMessageId: effectiveMsgId,
                tradeMarker,
            });
            // Keep in-memory copy fresh if multiple items in same email touch same symbol
            matchedStock.currentQuantity = newQty;
            matchedStock.processedMessageIds = [
                ...(matchedStock.processedMessageIds || []),
                ...(effectiveMsgId ? [effectiveMsgId] : []),
                tradeMarker,
            ].slice(-MAX_PROCESSED_IDS);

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

    const eventTimeMs = input.timestamp?.getTime() ?? Date.now();
    const skipReason = await reconcileEmailTrade({
        stock: matchedStock,
        source: "broker",
        type: tradeType,
        quantity: qty,
        eventTimeMs,
        effectiveMessageId: effectiveMsgId,
    });
    if (skipReason) {
        console.info(`[stock-webhook] Skipping ${matchedStock.symbol} ${tradeType} ${qty} (${skipReason})`);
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

    const tradeMarker = formatTradeMarker("broker", tradeType, qty, eventTimeMs);
    const newQty = await applyStockEmailUpdate({
        stock: matchedStock,
        type: tradeType,
        quantity: qty,
        effectiveMessageId: effectiveMsgId,
        tradeMarker,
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

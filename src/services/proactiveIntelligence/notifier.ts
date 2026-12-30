/**
 * proactiveIntelligence/notifier.ts — Direct User Notification Dispatcher.
 *
 * Dispatches notifications directly to the user (via Mobile Push and Webhook/Email)
 * WITHOUT storing notifications in the database or requiring an in-app inbox.
 */

import axios from "axios";
import { prisma } from "../../lib/prisma";
import type { DirectNotificationPayload } from "./types";

/**
 * Dispatch a direct notification to the user across configured channels.
 */
export async function dispatchDirectNotification(payload: DirectNotificationPayload): Promise<boolean> {
  let delivered = false;

  console.info(`[notifier] 🚀 Dispatching notification: "${payload.title}" -> ${payload.body}`);

  // Channel 1: Mobile Push Notification (Expo Push HTTP API)
  try {
    const pushDelivered = await sendExpoPushNotification(payload);
    if (pushDelivered) delivered = true;
  } catch (err) {
    console.warn("[notifier] Mobile push dispatch notice:", err);
  }

  // Channel 2: External Webhook (Telegram, Discord, Slack, Pushover, NTFY, etc.)
  try {
    const webhookDelivered = await sendWebhookNotification(payload);
    if (webhookDelivered) delivered = true;
  } catch (err) {
    console.warn("[notifier] Webhook dispatch notice:", err);
  }

  return delivered;
}

/**
 * Send mobile push notification via Expo Push API to all unique registered tokens.
 */
async function sendExpoPushNotification(payload: DirectNotificationPayload): Promise<boolean> {
  const tokenRecords = await prisma.aIMemory.findMany({
    where: { key: "expo_push_token" },
  });

  const envToken = process.env.EXPO_PUSH_TOKEN?.trim();
  const uniqueTokens = new Map<string, string[]>();

  for (const record of tokenRecords) {
    const trimmed = record.value?.trim();
    if (!trimmed) continue;
    const ids = uniqueTokens.get(trimmed) ?? [];
    ids.push(record.id);
    uniqueTokens.set(trimmed, ids);
  }

  if (envToken && !uniqueTokens.has(envToken)) {
    uniqueTokens.set(envToken, []);
  }

  if (uniqueTokens.size === 0) {
    console.info("[notifier] No registered Expo push token found in AIMemory or EXPO_PUSH_TOKEN. Push notification skipped.");
    return false;
  }

  const expoUrl = "https://exp.host/--/api/v2/push/send";
  let anyDelivered = false;

  for (const [pushToken, recordIds] of uniqueTokens.entries()) {
    try {
      const res = await axios.post(
        expoUrl,
        {
          to: pushToken,
          sound: "default",
          channelId: payload.channelId ?? "default",
          priority: "high",
          title: payload.title,
          body: payload.body,
          ...(payload.categoryId ? { categoryId: payload.categoryId } : {}),
          data: {
            route: payload.route,
            ...(payload.categoryId ? { categoryId: payload.categoryId } : {}),
            ...payload.metadata,
          },
        },
        {
          headers: {
            Accept: "application/json",
            "Accept-encoding": "gzip, deflate",
            "Content-Type": "application/json",
          },
          timeout: 5000,
        },
      );

      const ticketData = res.data?.data;
      if (ticketData?.status === "ok") {
        console.info(`[notifier] Expo Push dispatched successfully. Ticket ID: ${ticketData.id}`);
        anyDelivered = true;
      } else if (ticketData?.status === "error") {
        const errorCode = ticketData.details?.error;
        console.warn(`[notifier] Expo Push returned error status: ${ticketData.message ?? errorCode ?? "Unknown error"}`);
        if (errorCode === "DeviceNotRegistered" && recordIds.length > 0) {
          await prisma.aIMemory.deleteMany({ where: { id: { in: recordIds } } });
          console.info(`[notifier] Removed unregistered Expo push token (${recordIds.length} record(s)).`);
        }
      } else if (res.status >= 200 && res.status < 300) {
        anyDelivered = true;
      }
    } catch (err) {
      console.warn(`[notifier] Expo Push failed for token ${pushToken.slice(0, 18)}...:`, err);
    }
  }

  return anyDelivered;
}

const LAST_STOCK_SIG_KEY = "last_notified_stock_signature";
const LAST_SUGGESTION_ID_KEY = "last_notified_suggestion_id";

async function getMemoryValue(key: string): Promise<string | null> {
  const rec = await prisma.aIMemory.findFirst({ where: { key }, orderBy: { updatedAt: "desc" } });
  return rec?.value ?? null;
}

async function setMemoryValue(key: string, value: string): Promise<void> {
  const existing = await prisma.aIMemory.findFirst({ where: { key }, orderBy: { updatedAt: "desc" } });
  if (existing) {
    await prisma.aIMemory.update({
      where: { id: existing.id },
      data: { value, updatedAt: new Date() },
    });
  } else {
    await prisma.aIMemory.create({ data: { key, value } });
  }
}

export function buildStockNotificationContent(
  stockBuys: Array<{ symbol: string; quantity: number; entryPrice: number }>,
  stockSells: Array<{ symbol: string }>,
): { title: string; body: string; signature: string } {
  const buySymbols = stockBuys.map((b) => b.symbol.toUpperCase()).sort();
  const sellSymbols = stockSells.map((s) => s.symbol.toUpperCase()).sort();
  const signature = `BUY:${buySymbols.join(",")}|SELL:${sellSymbols.join(",")}`;

  const buyHighlights = stockBuys.map((b) => `${b.symbol} (${b.quantity} sh @ ₹${Math.round(b.entryPrice)})`);
  const sellHighlights = stockSells.map((s) => s.symbol);

  if (stockBuys.length > 0 && stockSells.length > 0) {
    return {
      title: `🎯 Stock Alert: ${stockBuys.length} Buy & ${stockSells.length} Sell Signal${stockBuys.length + stockSells.length > 1 ? "s" : ""}`,
      body: `Buy: ${buyHighlights.join(", ")}. Sell/Exit: ${sellHighlights.join(", ")}.`,
      signature,
    };
  }

  if (stockSells.length > 0) {
    return {
      title: `⚠️ Stock Sell Alert: ${stockSells.length} Exit Signal${stockSells.length > 1 ? "s" : ""}`,
      body: `Review exit signal${stockSells.length > 1 ? "s" : ""} for ${sellHighlights.join(", ")} in Stock Intelligence.`,
      signature,
    };
  }

  return {
    title: `🎯 Stock Alert: ${stockBuys.length} Swing Setup${stockBuys.length > 1 ? "s" : ""} Ready`,
    body: `${buyHighlights.join(", ")} sized within your monthly trading credit with ATR stop-losses.`,
    signature,
  };
}

/**
 * Notify for actionable BUY/SELL stock signals once per unique sessionDate+signal set.
 * Only marks the signature as notified when at least one channel succeeds.
 */
export async function notifyStockSignalsIfNew(params: {
  sessionDate: string;
  recommendations: Array<{ type: string; symbol: string; quantity?: number; entryPrice?: number | null }>;
}): Promise<boolean> {
  const stockBuys = params.recommendations
    .filter((r) => r.type === "BUY")
    .map((r) => ({ symbol: r.symbol, quantity: r.quantity ?? 0, entryPrice: r.entryPrice ?? 0 }));
  const stockSells = params.recommendations
    .filter((r) => r.type === "SELL")
    .map((r) => ({ symbol: r.symbol }));

  if (stockBuys.length === 0 && stockSells.length === 0) return false;

  const content = buildStockNotificationContent(stockBuys, stockSells);
  const fullSignature = `${params.sessionDate}|${content.signature}`;
  const lastSig = await getMemoryValue(LAST_STOCK_SIG_KEY);
  if (lastSig === fullSignature) {
    return false;
  }

  const delivered = await dispatchDirectNotification({
    title: content.title,
    body: content.body,
    route: "/wealth?sub=stocks&tab=recs",
    categoryId: "STOCK_SIGNAL",
    metadata: {
      sessionDate: params.sessionDate,
      stockBuyCount: stockBuys.length,
      stockSellCount: stockSells.length,
      symbols: [...stockBuys.map((b) => b.symbol), ...stockSells.map((s) => s.symbol)],
    },
  });

  if (delivered) {
    await setMemoryValue(LAST_STOCK_SIG_KEY, fullSignature);
  }
  return delivered;
}

/**
 * Notify once per newly generated monthly investment suggestion when actionable funds exist.
 * Only marks the suggestion ID as notified when at least one channel succeeds.
 */
export async function notifyMonthlySuggestionIfNew(suggestion: {
  id: string;
  phase?: string;
  totalInvestable?: number | null;
  totalStockInvestable?: number | null;
}): Promise<boolean> {
  const mfAmount = suggestion.totalInvestable ?? 0;
  const stockCredit = suggestion.totalStockInvestable ?? 0;
  const isActionable = mfAmount > 0 || (suggestion.phase !== "CRISIS" && stockCredit > 0);
  if (!suggestion.id || !isActionable) return false;

  const lastId = await getMemoryValue(LAST_SUGGESTION_ID_KEY);
  if (lastId === suggestion.id) {
    return false;
  }

  const mfAmtStr = Math.round(mfAmount).toLocaleString("en-IN");
  const stockCreditStr = Math.round(stockCredit).toLocaleString("en-IN");
  const delivered = await dispatchDirectNotification({
    title: "💼 Monthly Investment Plan Ready",
    body:
      mfAmount > 0
        ? `Monthly surplus provisioned: ₹${mfAmtStr} for Mutual Funds and ₹${stockCreditStr} Stock Credit for this cycle.`
        : `Monthly stock credit provisioned: ₹${stockCreditStr} available for this cycle.`,
    route: "/wealth?sub=cycle",
    categoryId: "MONTHLY_PLAN",
    metadata: { suggestionId: suggestion.id },
  });

  if (delivered) {
    await setMemoryValue(LAST_SUGGESTION_ID_KEY, suggestion.id);
  }
  return delivered;
}

/**
 * Deduplicated notification helper backed by AIMemory (no extra DB table).
 * Only records the signature when at least one channel succeeds.
 */
export async function notifyOnceByKey(
  memoryKey: string,
  signature: string,
  payload: DirectNotificationPayload,
): Promise<boolean> {
  const last = await getMemoryValue(memoryKey);
  if (last === signature) {
    return false;
  }
  const delivered = await dispatchDirectNotification(payload);
  if (delivered) {
    await setMemoryValue(memoryKey, signature);
  }
  return delivered;
}

export { LAST_STOCK_SIG_KEY, LAST_SUGGESTION_ID_KEY, getMemoryValue, setMemoryValue };

/**
 * Send notification to an external webhook (e.g. Discord, Telegram, Pushover, NTFY) if configured.
 */
async function sendWebhookNotification(payload: DirectNotificationPayload): Promise<boolean> {
  const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL;
  if (!webhookUrl) return false;

  const content = `**${payload.title}**\n${payload.body}\n[Open in App](${payload.route})`;

  const res = await axios.post(
    webhookUrl,
    {
      content,
      text: content,
      title: payload.title,
      message: payload.body,
    },
    { timeout: 5000 },
  );

  return res.status >= 200 && res.status < 300;
}

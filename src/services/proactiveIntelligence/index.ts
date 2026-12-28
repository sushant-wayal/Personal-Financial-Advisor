/**
 * proactiveIntelligence/index.ts — Master Proactive Financial Intelligence Orchestrator.
 *
 * Orchestrates all 3 underlying engines proactively in the background:
 * 1. Mutual Funds & Monthly Stock Credit: getOrGenerateInvestmentSuggestion()
 * 2. Daily Swing Stocks: generateDailyRecommendations({ forceRerun: true })
 * 3. Daily IPOs: generateDailyIpoRecommendations({ forceRerun: true })
 *
 * Evaluates actionable suggestions and directly dispatches notifications to the user
 * (WITHOUT saving notifications in the database).
 */

import { getOrGenerateInvestmentSuggestion } from "../investmentEngine";
import { generateDailyRecommendations } from "../stockRecommendations";
import { generateDailyIpoRecommendations } from "../ipoRecommendations";
import { syncPaperPortfolioWithMarketBars } from "../paperTrading";
import { fetchUniverseData, isStockTradingDay } from "../marketData";
import { DEFAULT_UNIVERSE_SYMBOLS } from "../../config/stockEngineDefaults";
import {
  buildStockNotificationContent,
  dispatchDirectNotification,
  getMemoryValue,
  LAST_STOCK_SIG_KEY,
  LAST_SUGGESTION_ID_KEY,
  notifyMonthlySuggestionIfNew,
  setMemoryValue,
} from "./notifier";
import { runAllDailyEvaluators } from "./evaluators";
import type { ActionableIntelligenceReport } from "./types";

export async function runDailyProactiveIntelligence(options?: {
  forceNotify?: boolean;
}): Promise<ActionableIntelligenceReport> {
  const startTime = Date.now();
  console.info("[proactiveIntelligence] 🌅 Starting master daily pre-computation pipeline...");

  // 1 & 2. Stock Intelligence (only executes on open stock market trading days)
  const tradingDayCheck = isStockTradingDay();
  let stockRun: any = null;
  let stockBuys: any[] = [];
  let stockSells: any[] = [];

  if (tradingDayCheck.isTradingDay) {
    try {
      const symbols = DEFAULT_UNIVERSE_SYMBOLS.slice(0, 30);
      await fetchUniverseData(symbols, "NSE", 250);
    } catch (err) {
      console.warn("[proactiveIntelligence] Market data sync notice:", err);
    }

    stockRun = await generateDailyRecommendations({ forceRerun: true });
    stockBuys = stockRun.recommendations.filter((r: any) => r.type === "BUY");
    stockSells = stockRun.recommendations.filter((r: any) => r.type === "SELL");

    try {
      await syncPaperPortfolioWithMarketBars();
    } catch (err) {
      console.warn("[proactiveIntelligence] Paper portfolio sync notice:", err);
    }
  } else {
    console.info(`[proactiveIntelligence] Stock market closed today (${tradingDayCheck.reason}). Skipping stock pre-computation.`);
  }

  // 3. Pre-calculate IPO Intelligence Recommendations (obeys daily session run)
  const ipoRun = await generateDailyIpoRecommendations();
  const bestIpo = ipoRun.bestPick;

  // 4. Pre-calculate / Refresh Monthly Investment Suggestion & Stock Credit Pool
  // Skip inline notification so this orchestrator handles dispatch once without racing.
  let monthlySuggestionResult: any = null;
  try {
    monthlySuggestionResult = await getOrGenerateInvestmentSuggestion({ skipNotification: true });
  } catch (err) {
    console.warn("[proactiveIntelligence] Investment engine cycle notice:", err);
  }

  // 5. Actionable Decision Analysis
  const hasStockAction = stockBuys.length > 0 || stockSells.length > 0;
  const ipoHurdle = bestIpo?.score.hurdleApplied ?? 65;
  const hasIpoAction =
    bestIpo !== null &&
    bestIpo.actionTiming !== "WAIT_FOR_DAY_3" &&
    bestIpo.score.totalScore >= ipoHurdle;

  // Determine whether the active monthly suggestion still needs its one-time notification
  // (avoids dropping suggestions created >24h ago over weekends or before a push token existed).
  const suggestionRecord = monthlySuggestionResult?.suggestion;
  const mfAmount = suggestionRecord?.totalInvestable ?? 0;
  const stockCredit = suggestionRecord?.stockCycle?.totalInvestable ?? 0;
  const suggestionIsActionable = mfAmount > 0 || (suggestionRecord?.phase !== "CRISIS" && stockCredit > 0);
  const lastNotifiedSuggestionId = suggestionRecord?.id
    ? await getMemoryValue(LAST_SUGGESTION_ID_KEY)
    : null;
  const hasMonthlyMfAction = Boolean(
    suggestionRecord?.id &&
      suggestionIsActionable &&
      lastNotifiedSuggestionId !== suggestionRecord.id,
  );

  // Extract highlights
  const stockHighlights = stockBuys.map((b) => `${b.symbol} (${b.quantity} sh @ ₹${b.entryPrice.toFixed(0)})`);

  let notificationTitle = "";
  let notificationBody = "";
  let notificationRoute = "/wealth?sub=stocks&tab=recs";
  let notificationCategoryId: "STOCK_SIGNAL" | "IPO_ALERT" | "MONTHLY_PLAN" | undefined;
  let notificationMetadata: Record<string, unknown> = {
    stockBuyCount: stockBuys.length,
    stockSellCount: stockSells.length,
    bestIpoSymbol: bestIpo?.symbol,
  };
  let shouldNotify = options?.forceNotify || false;
  let stockSignature: string | null = null;
  const stockSessionDate = stockRun?.marketSessionDate ?? ipoRun.sessionDate;

  // Formulate direct notification for Stock / IPO
  if (hasStockAction && hasIpoAction) {
    shouldNotify = true;
    const stockSummaryParts: string[] = [];
    if (stockBuys.length > 0) {
      stockSummaryParts.push(`${stockBuys.length} buy setup${stockBuys.length > 1 ? "s" : ""}`);
    }
    if (stockSells.length > 0) {
      stockSummaryParts.push(`${stockSells.length} sell signal${stockSells.length > 1 ? "s" : ""}`);
    }
    stockSignature = `${stockSessionDate}|${buildStockNotificationContent(stockBuys, stockSells).signature}`;
    notificationTitle = "☀️ North Morning Intel: Action Items for Today";
    notificationBody = `IPO: Apply for ${bestIpo.companyName} (${bestIpo.score.totalScore}/100, ${bestIpo.qibSub}x QIB). Stocks: ${stockSummaryParts.join(" & ")}.`;
    notificationRoute = "/wealth?sub=stocks&tab=recs";
    notificationCategoryId = "STOCK_SIGNAL";
    notificationMetadata = {
      ...notificationMetadata,
      sessionDate: stockSessionDate,
      symbols: [...stockBuys.map((b) => b.symbol), ...stockSells.map((s) => s.symbol)],
    };
  } else if (hasIpoAction) {
    shouldNotify = true;
    notificationTitle = `🚀 IPO Alert: ${bestIpo.companyName} (${bestIpo.score.totalScore}/100)`;
    notificationBody = `Ranked #1 Best Pick (${bestIpo.qibSub}x QIB demand, ${bestIpo.totalSub ?? 0}x total). Bid 1 Lot @ ₹${bestIpo.priceCap} cut-off on final day.`;
    notificationRoute = "/wealth?sub=ipos&tab=open";
    notificationCategoryId = "IPO_ALERT";
    notificationMetadata = {
      ...notificationMetadata,
      actionType: "MARK_IPO_APPLIED",
      symbol: bestIpo.symbol,
    };
  } else if (hasStockAction) {
    shouldNotify = true;
    const stockContent = buildStockNotificationContent(stockBuys, stockSells);
    stockSignature = `${stockSessionDate}|${stockContent.signature}`;
    notificationTitle = stockContent.title;
    notificationBody = stockContent.body;
    notificationRoute = "/wealth?sub=stocks&tab=recs";
    notificationCategoryId = "STOCK_SIGNAL";
    notificationMetadata = {
      ...notificationMetadata,
      sessionDate: stockSessionDate,
      symbols: [...stockBuys.map((b) => b.symbol), ...stockSells.map((s) => s.symbol)],
    };
  } else if (hasMonthlyMfAction) {
    shouldNotify = true;
    const mfAmt = Math.round(mfAmount).toLocaleString("en-IN");
    const stockCreditStr = Math.round(stockCredit).toLocaleString("en-IN");
    notificationTitle = "💼 Monthly Investment Plan Ready";
    notificationBody =
      mfAmount > 0
        ? `Monthly surplus provisioned: ₹${mfAmt} for Mutual Funds (Nifty 50, Next 50, Midcap) and ₹${stockCreditStr} Stock Credit for this cycle.`
        : `Monthly stock credit provisioned: ₹${stockCreditStr} available for this cycle.`;
    notificationRoute = "/wealth?sub=cycle";
    notificationCategoryId = "MONTHLY_PLAN";
    notificationMetadata = {
      ...notificationMetadata,
      suggestionId: suggestionRecord?.id,
    };
  }

  // 6. Direct Dispatch (No DB notification table)
  let notificationDispatched = false;
  if (shouldNotify && notificationTitle && notificationBody) {
    notificationDispatched = await dispatchDirectNotification({
      title: notificationTitle,
      body: notificationBody,
      route: notificationRoute,
      categoryId: notificationCategoryId,
      metadata: notificationMetadata,
    });

    if (notificationDispatched) {
      if (stockSignature) {
        await setMemoryValue(LAST_STOCK_SIG_KEY, stockSignature);
      }
      if (!hasStockAction && !hasIpoAction && hasMonthlyMfAction && suggestionRecord?.id) {
        await setMemoryValue(LAST_SUGGESTION_ID_KEY, suggestionRecord.id);
      }
    }
  }

  // Do not suppress a newly generated Monthly MF plan just because Stock/IPO also fired today.
  if ((hasStockAction || hasIpoAction) && hasMonthlyMfAction && suggestionRecord) {
    const monthlyDispatched = await notifyMonthlySuggestionIfNew({
      id: suggestionRecord.id,
      phase: suggestionRecord.phase,
      totalInvestable: suggestionRecord.totalInvestable,
      totalStockInvestable: stockCredit,
    });
    if (monthlyDispatched) notificationDispatched = true;
  }

  // 7. Run all other daily evaluators (liabilities, deposits, recurring/subs, IPO lifecycle, goals, phase/deficit, stock risk/paper, system health)
  let additionalAlertsSent = 0;
  let alertCategories: string[] = [];
  try {
    const evalSummary = await runAllDailyEvaluators({
      financialPhase: suggestionRecord?.phase ?? stockRun?.financialPhase ?? null,
    });
    additionalAlertsSent = evalSummary.sentCount;
    alertCategories = evalSummary.categories;
    if (evalSummary.sentCount > 0) notificationDispatched = true;
  } catch (err) {
    console.warn("[proactiveIntelligence] Daily evaluators notice:", err);
  }

  const durationMs = Date.now() - startTime;
  console.info(`[proactiveIntelligence] ✅ Pre-computation complete in ${durationMs}ms. Notification dispatched: ${notificationDispatched} (extra: ${additionalAlertsSent})`);

  return {
    sessionDate: ipoRun.sessionDate,
    hasStockAction,
    stockBuyCount: stockBuys.length,
    stockSellCount: stockSells.length,
    stockHighlights,
    hasIpoAction,
    bestIpoSymbol: bestIpo?.symbol ?? null,
    bestIpoExpectedGain: null,
    bestIpoVerdict: bestIpo?.verdict ?? null,
    hasMonthlyMfAction,
    monthlyInvestableTotal: suggestionRecord?.totalInvestable ?? null,
    monthlyStockCredit: suggestionRecord ? stockCredit : null,
    notificationDispatched,
    notificationTitle: shouldNotify ? notificationTitle : undefined,
    notificationBody: shouldNotify ? notificationBody : undefined,
    notificationRoute: shouldNotify ? notificationRoute : undefined,
    additionalAlertsSent,
    alertCategories,
  };
}

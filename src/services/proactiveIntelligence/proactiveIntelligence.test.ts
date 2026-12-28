import { describe, it, expect, vi } from "vitest";
import { runDailyProactiveIntelligence } from "./index";
import * as investmentEngineService from "../investmentEngine";
import * as stockRecService from "../stockRecommendations";
import * as ipoRecService from "../ipoRecommendations";
import * as paperTradingService from "../paperTrading";
import * as notifierService from "./notifier";

vi.mock("../marketData", () => ({
  fetchUniverseData: vi.fn().mockResolvedValue({ successCount: 30 }),
  isStockTradingDay: vi.fn().mockReturnValue({ isTradingDay: true, dateStr: "2026-10-27" }),
}));

vi.mock("../stockRecommendations", () => ({
  generateDailyRecommendations: vi.fn(),
}));

vi.mock("../ipoRecommendations", () => ({
  generateDailyIpoRecommendations: vi.fn(),
}));

vi.mock("../investmentEngine", () => ({
  getOrGenerateInvestmentSuggestion: vi.fn(),
}));

vi.mock("../paperTrading", () => ({
  syncPaperPortfolioWithMarketBars: vi.fn().mockResolvedValue({ totalEquity: 100000 }),
}));

vi.mock("./evaluators", () => ({
  runAllDailyEvaluators: vi.fn().mockResolvedValue({ sentCount: 0, categories: [] }),
}));

vi.mock("./notifier", () => ({
  LAST_STOCK_SIG_KEY: "last_notified_stock_signature",
  LAST_SUGGESTION_ID_KEY: "last_notified_suggestion_id",
  dispatchDirectNotification: vi.fn().mockResolvedValue(true),
  getMemoryValue: vi.fn().mockResolvedValue(null),
  setMemoryValue: vi.fn().mockResolvedValue(undefined),
  notifyMonthlySuggestionIfNew: vi.fn().mockResolvedValue(true),
  buildStockNotificationContent: vi.fn((buys: Array<{ symbol: string; quantity: number; entryPrice: number }>, sells: Array<{ symbol: string }>) => {
    const buySymbols = buys.map((b) => b.symbol.toUpperCase()).sort();
    const sellSymbols = sells.map((s) => s.symbol.toUpperCase()).sort();
    const signature = `BUY:${buySymbols.join(",")}|SELL:${sellSymbols.join(",")}`;
    if (buys.length > 0 && sells.length === 0) {
      return { title: `🎯 Stock Alert: ${buys.length} Swing Setup${buys.length > 1 ? "s" : ""} Ready`, body: "buys", signature };
    }
    return { title: `⚠️ Stock Sell Alert: ${sells.length} Exit Signal${sells.length > 1 ? "s" : ""}`, body: `Review ${sellSymbols.join(", ")}`, signature };
  }),
}));

describe("Proactive Intelligence Orchestrator", () => {
  it("orchestrates daily pre-computation and dispatches notification when actionable Stock and IPO exist", async () => {
    vi.mocked(stockRecService.generateDailyRecommendations).mockResolvedValue({
      marketSessionDate: "2026-10-27",
      marketRegime: "BULLISH",
      financialPhase: "WEALTH_BUILDING",
      recommendations: [
        {
          type: "BUY",
          symbol: "WAAREE",
          exchange: "NSE",
          timestamp: new Date(),
          latestPrice: 1503,
          latestPriceTimestamp: new Date(),
          dataSource: "YAHOO",
          strategy: "TREND_PULLBACK",
          strategyVersion: "1.0",
          score: { totalScore: 82 } as any,
          entryPrice: 1503,
          entryCondition: "LIMIT",
          quantity: 9,
          estimatedCapital: 13527,
          estimatedCosts: 25,
          stopLoss: 1410,
          targetPrice: 1650,
          trailingExitRules: "",
          expectedHoldingDays: 10,
          riskRewardRatio: 1.8,
          portfolioAllocationAfter: 15,
          sectorExposureAfter: 15,
          reasonsFor: ["Strong momentum"],
          reasonsAgainst: [],
          uncertainties: [],
          cancellationConditions: [],
          maxChasePrice: 1520,
        },
      ],
    } as any);

    vi.mocked(ipoRecService.generateDailyIpoRecommendations).mockResolvedValue({
      id: "run_1",
      sessionDate: "2026-10-27",
      marketRegime: "BULLISH",
      totalOpenIpos: 3,
      bestIpoSymbol: "WAAREE",
      bestIpoVerdict: "STRONG_APPLY",
      aiSynthesis: "Top pick",
      bestPick: {
        companyName: "Waaree Energies",
        symbol: "WAAREE",
        gmpPercent: 0,
        gmpAmount: 0,
        priceCap: 1503,
        lotSize: 9,
        qibSub: 27.8,
        totalSub: 18.2,
        actionTiming: "ACTIONABLE",
        score: { totalScore: 88, hurdleApplied: 65 } as any,
      } as any,
      openIpos: [],
      upcomingIpos: [],
      closedIpos: [],
      personalBudget: {} as any,
    });

    vi.mocked(investmentEngineService.getOrGenerateInvestmentSuggestion).mockResolvedValue({
      suggestion: {
        createdAt: new Date(),
        totalInvestable: 24000,
        stockCycle: { totalInvestable: 16000 },
      },
    } as any);

    const report = await runDailyProactiveIntelligence();

    expect(report.hasStockAction).toBe(true);
    expect(report.hasIpoAction).toBe(true);
    expect(report.stockBuyCount).toBe(1);
    expect(report.bestIpoSymbol).toBe("WAAREE");
    expect(notifierService.dispatchDirectNotification).toHaveBeenCalledTimes(1);
    expect(paperTradingService.syncPaperPortfolioWithMarketBars).toHaveBeenCalledTimes(1);
    expect(report.notificationDispatched).toBe(true);
  });

  it("suppresses notification when no actionable opportunities exist (Zero Spam)", async () => {
    vi.mocked(notifierService.dispatchDirectNotification).mockClear();
    vi.mocked(notifierService.notifyMonthlySuggestionIfNew).mockClear();
    vi.mocked(notifierService.getMemoryValue).mockResolvedValue("sug_old");

    vi.mocked(stockRecService.generateDailyRecommendations).mockResolvedValue({
      marketSessionDate: "2026-10-27",
      marketRegime: "BEARISH",
      financialPhase: "WEALTH_BUILDING",
      recommendations: [], // Zero buys in bearish regime
    } as any);

    vi.mocked(ipoRecService.generateDailyIpoRecommendations).mockResolvedValue({
      id: "run_2",
      sessionDate: "2026-10-27",
      marketRegime: "BEARISH",
      totalOpenIpos: 1,
      bestIpoSymbol: null,
      bestIpoVerdict: "AVOID_ALL",
      aiSynthesis: null,
      bestPick: null, // Zero qualifying IPOs
      openIpos: [],
      upcomingIpos: [],
      closedIpos: [],
      personalBudget: {} as any,
    });

    vi.mocked(investmentEngineService.getOrGenerateInvestmentSuggestion).mockResolvedValue({
      suggestion: {
        id: "sug_old",
        createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
        totalInvestable: 24000,
        stockCycle: { totalInvestable: 16000 },
      },
    } as any);

    const report = await runDailyProactiveIntelligence();

    expect(report.hasStockAction).toBe(false);
    expect(report.hasIpoAction).toBe(false);
    expect(report.hasMonthlyMfAction).toBe(false);
    expect(notifierService.dispatchDirectNotification).not.toHaveBeenCalled();
    expect(report.notificationDispatched).toBe(false);
  });

  it("notifies SELL-only stock alerts accurately and still dispatches unnotified monthly suggestion", async () => {
    vi.mocked(notifierService.dispatchDirectNotification).mockClear();
    vi.mocked(notifierService.notifyMonthlySuggestionIfNew).mockClear();
    vi.mocked(notifierService.setMemoryValue).mockClear();
    vi.mocked(notifierService.getMemoryValue).mockResolvedValue(null);

    vi.mocked(stockRecService.generateDailyRecommendations).mockResolvedValue({
      marketSessionDate: "2026-12-01",
      marketRegime: "NEUTRAL",
      financialPhase: "EF_BUILDING",
      recommendations: [{ type: "SELL", symbol: "ETERNAL", exchange: "NSE" }],
    } as any);

    vi.mocked(ipoRecService.generateDailyIpoRecommendations).mockResolvedValue({
      id: "run_3",
      sessionDate: "2026-12-01",
      marketRegime: "NEUTRAL",
      totalOpenIpos: 0,
      bestIpoSymbol: null,
      bestIpoVerdict: "AVOID_ALL",
      aiSynthesis: null,
      bestPick: null,
      openIpos: [],
      upcomingIpos: [],
      closedIpos: [],
      personalBudget: {} as any,
    });

    vi.mocked(investmentEngineService.getOrGenerateInvestmentSuggestion).mockResolvedValue({
      suggestion: {
        id: "sug_weekend",
        phase: "EF_BUILDING",
        createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), // >24h old (e.g. Friday evening)
        totalInvestable: 15000,
        stockCycle: { totalInvestable: 3000 },
      },
    } as any);

    const report = await runDailyProactiveIntelligence();

    expect(report.hasStockAction).toBe(true);
    expect(report.hasMonthlyMfAction).toBe(true);
    expect(report.monthlyStockCredit).toBe(3000);
    expect(report.notificationTitle).not.toContain("0 Swing Setup");
    expect(report.notificationTitle).toContain("Sell");
    expect(notifierService.dispatchDirectNotification).toHaveBeenCalledTimes(1);
    expect(notifierService.notifyMonthlySuggestionIfNew).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sug_weekend", totalStockInvestable: 3000 }),
    );
    expect(notifierService.setMemoryValue).toHaveBeenCalledWith(
      "last_notified_stock_signature",
      "2026-12-01|BUY:|SELL:ETERNAL",
    );
  });
});

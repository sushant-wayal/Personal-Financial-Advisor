import { describe, it, expect, vi, afterEach } from "vitest";
import { prisma } from "../../lib/prisma";
import {
  formatPersistedRun,
  getCrossSessionInvestedItems,
  mergeCrossSessionInvestedItems,
  resolvePositionStartDate,
} from "./index";
import { calculateStockBrokerage, calculateStockCharges } from "../shared";

describe("formatPersistedRun — Stock Recommendation Serialization", () => {
  it("correctly unpacks database run record into domain RecommendationRun with recommendations array", () => {
    const rawRecord = {
      id: "run-123",
      marketSessionDate: new Date("2026-10-30T00:00:00.000Z"),
      marketRegime: "NEUTRAL",
      financialPhase: "EF_BUILDING",
      capitalAllocation: JSON.stringify({
        eligibleNewPurchaseBudget: 746,
        bindingConstraint: "market_regime_moderated",
        financialPhase: "EF_BUILDING",
      }),
      dataQuality: "VALID",
      strategyVersions: JSON.stringify({
        RELATIVE_STRENGTH: "1.0.0",
        TREND_PULLBACK: "1.0.0",
        MOMENTUM: "1.0.0",
      }),
      candidateCount: 40,
      eligibleCount: 15,
      rejections: JSON.stringify([{ symbol: "RELIANCE", reason: "Score too low" }]),
      warnings: JSON.stringify(["Minor data latency on benchmark"]),
      aiExplanation: "Today's pipeline has identified a single high-probability entry in ETERNAL.",
      status: "COMPLETE",
      pipelineDurationMs: 450,
      createdAt: new Date("2026-10-30T04:14:52.943Z"),
      items: [
        {
          id: "item-1",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "BUY",
          status: "PENDING",
          investedAt: null,
          investedAmount: null,
          detail: JSON.stringify({
            type: "BUY",
            symbol: "ETERNAL",
            exchange: "NSE",
            status: "PENDING",
            entryPrice: 342.45,
            quantity: 2,
            estimatedCapital: 684.9,
            stopLoss: 320.16,
            targetPrice: 380.95,
            strategy: "RELATIVE_STRENGTH",
            reasonsFor: ["Strong 20-day absolute gain of +7.0%"],
          }),
        },
      ],
    };

    const run = formatPersistedRun(rawRecord);

    expect(run.id).toBe("run-123");
    expect(run.marketSessionDate).toBe("2026-10-30");
    expect(run.marketRegime).toBe("NEUTRAL");
    expect(run.financialPhase).toBe("EF_BUILDING");
    expect(run.capitalAllocation.eligibleNewPurchaseBudget).toBe(746);
    expect(run.rejections).toHaveLength(1);
    expect(run.rejections[0].symbol).toBe("RELIANCE");
    expect(run.warnings).toEqual(["Minor data latency on benchmark"]);

    // Key fix verification: recommendations array must be populated with all unpacked fields
    expect(run.recommendations).toHaveLength(1);
    const buy = run.recommendations[0];
    expect(buy.type).toBe("BUY");
    expect(buy.symbol).toBe("ETERNAL");
    expect((buy as any).quantity).toBe(2);
    expect((buy as any).entryPrice).toBe(342.45);
    expect((buy as any).stopLoss).toBe(320.16);
    expect((buy as any).targetPrice).toBe(380.95);
    expect((buy as any).status).toBe("PENDING");
  });

  it("handles corrupted or empty item details gracefully without throwing", () => {
    const rawRecord = {
      id: "run-empty",
      marketSessionDate: new Date("2026-10-30T00:00:00.000Z"),
      marketRegime: "BULLISH",
      financialPhase: "WEALTH_BUILDING",
      capitalAllocation: "not-json",
      dataQuality: "VALID",
      strategyVersions: "not-json",
      candidateCount: 0,
      eligibleCount: 0,
      rejections: "invalid-json",
      warnings: "invalid-json",
      aiExplanation: null,
      status: "COMPLETE",
      pipelineDurationMs: 120,
      createdAt: new Date("2026-10-30T04:14:52.943Z"),
      items: [
        {
          id: "corrupted-item",
          symbol: "TCS",
          exchange: "NSE",
          type: "HOLD",
          detail: "invalid-json{{{",
        },
      ],
    };

    const run = formatPersistedRun(rawRecord);

    expect(run.recommendations).toHaveLength(1);
    expect(run.recommendations[0].symbol).toBe("TCS");
    expect(run.recommendations[0].type).toBe("HOLD");
    expect(run.capitalAllocation).toEqual({});
    expect(run.strategyVersions).toEqual({});
    expect(run.rejections).toEqual([]);
    expect(run.warnings).toEqual([]);
  });

  it("carries over status: INVESTED, investedAmount, and execution details to unpacked recommendation", () => {
    const rawRecord = {
      id: "run-invested",
      marketSessionDate: new Date("2026-10-30T00:00:00.000Z"),
      marketRegime: "NEUTRAL",
      financialPhase: "EF_BUILDING",
      capitalAllocation: "{}",
      dataQuality: "VALID",
      strategyVersions: "{}",
      candidateCount: 1,
      eligibleCount: 1,
      rejections: "[]",
      warnings: "[]",
      aiExplanation: "Invested run",
      status: "COMPLETE",
      pipelineDurationMs: 100,
      createdAt: new Date("2026-10-30T04:14:52.943Z"),
      items: [
        {
          id: "item-invested-1",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "BUY",
          status: "INVESTED",
          investedAt: new Date("2026-10-30T06:12:46.000Z"),
          investedAmount: 686.0,
          detail: JSON.stringify({
            type: "BUY",
            symbol: "ETERNAL",
            exchange: "NSE",
            status: "INVESTED",
            entryPrice: 342.45,
            executedPrice: 343.0,
            quantity: 2,
            tradeValue: 686.0,
            brokerage: 6.71,
            investedAmount: 686.0,
            totalDeduction: 692.71,
            stopLoss: 320.16,
            targetPrice: 380.95,
            strategy: "RELATIVE_STRENGTH",
            reasonsFor: ["Strong absolute gain"],
          }),
        },
      ],
    };

    const run = formatPersistedRun(rawRecord);

    expect(run.recommendations).toHaveLength(1);
    const buy = run.recommendations[0];
    expect(buy.id).toBe("item-invested-1");
    expect(buy.status).toBe("INVESTED");
    expect((buy as any).investedAmount).toBe(686.0);
    expect((buy as any).executedPrice).toBe(343.0);
    expect((buy as any).brokerage).toBe(6.71);
    expect(new Date((buy as any).investedAt).toISOString()).toBe("2026-10-30T06:12:46.000Z");
  });

  it("calculates itemized regulatory delivery charges accurately", () => {
    // For 686 trade:
    // brokerage: max(5, min(0.001 * 686, 20)) = 5
    // stt: 0.001 * 686 = 0.69
    // stampDuty: 0.00015 * 686 = 0.10
    // exchangeCharges: 0.0000297 * 686 = 0.02
    // gst: 0.18 * (5 + 0.02) = 0.90
    // total: 5 + 0.69 + 0.10 + 0.02 + 0.90 = 6.71
    const charges686 = calculateStockCharges(686);
    expect(charges686.brokerage).toBe(5);
    expect(charges686.stt).toBe(0.69);
    expect(charges686.stampDuty).toBe(0.1);
    expect(charges686.exchangeCharges).toBe(0.02);
    expect(charges686.gst).toBe(0.9);
    expect(charges686.totalCharges).toBe(6.71);
    expect(calculateStockBrokerage(686)).toBe(6.71);

    // Large trade capping at max brokerage ₹20:
    const chargesLarge = calculateStockCharges(25000);
    expect(chargesLarge.brokerage).toBe(20);

    // Zero or negative trade value
    expect(calculateStockBrokerage(0)).toBe(0);
    expect(calculateStockBrokerage(-100)).toBe(0);
  });

  it("incorporates live capital allocation when passed to formatPersistedRun", () => {
    const rawRecord = {
      id: "run-live-alloc",
      marketSessionDate: new Date("2026-10-30T00:00:00.000Z"),
      marketRegime: "NEUTRAL",
      financialPhase: "EF_BUILDING",
      capitalAllocation: JSON.stringify({ eligibleNewPurchaseBudget: 597 }),
      dataQuality: "VALID",
      strategyVersions: "{}",
      candidateCount: 1,
      eligibleCount: 1,
      rejections: "[]",
      warnings: "[]",
      aiExplanation: null,
      status: "COMPLETE",
      pipelineDurationMs: 100,
      createdAt: new Date("2026-10-30T04:14:52.943Z"),
      items: [],
    };

    const liveAllocation = {
      timestamp: new Date(),
      status: "ACTIVE" as const,
      statusReason: "Verified",
      verifiedLiquidCash: 10000,
      efTargetAmount: 50000,
      efAllocatedCash: 50000,
      efShortfall: 0,
      protectedEmergencyReserve: 50000,
      essentialExpensesCash: 0,
      nearTermGoalCommitments: 0,
      upcomingObligations: 0,
      otherProtectedCash: 0,
      totalDeductions: 0,
      potentiallyDeployableCash: 454,
      financialPhase: "WEALTH_BUILDING" as const,
      phaseMaxPct: 20,
      phaseLimitedCapital: 454,
      marketRegime: "NEUTRAL" as const,
      marketRegimeFactor: 0.65,
      regimeLimitedCapital: 295,
      totalTradingBase: 1000,
      maxPermittedExposure: 500,
      remainingExposureCapacity: 112,
      deployedCapital: 686,
      eligibleNewPurchaseBudget: 112,
      bindingConstraint: "exposure_cap_limit",
      deductions: [],
      dataTimestamp: new Date(),
      warnings: [],
      cycleStockTradingPool: 1147,
      remainingCycleStockBalance: 454,
      cycleMfInvestable: 0,
      drawdownThrottleFactor: 1,
      availablePositionSlots: 4,
      slotCapacity: 127,
    };

    const run = formatPersistedRun(rawRecord, liveAllocation);
    expect(run.capitalAllocation.eligibleNewPurchaseBudget).toBe(112);
    expect(run.capitalAllocation.remainingCycleStockBalance).toBe(454);
    expect(run.capitalAllocation.cycleStockTradingPool).toBe(1147);
  });

  it("unpacks HOLD recommendation with total returns and day change fields", () => {
    const rawRecord = {
      id: "run-hold-test",
      marketSessionDate: new Date("2026-11-20T00:00:00.000Z"),
      marketRegime: "BULLISH",
      financialPhase: "WEALTH_BUILDING",
      capitalAllocation: "{}",
      dataQuality: "VALID",
      strategyVersions: "{}",
      candidateCount: 1,
      eligibleCount: 1,
      rejections: "[]",
      warnings: "[]",
      aiExplanation: "Hold test",
      status: "COMPLETE",
      pipelineDurationMs: 150,
      createdAt: new Date("2026-11-20T04:14:52.943Z"),
      items: [
        {
          id: "item-hold-1",
          symbol: "INFY",
          exchange: "NSE",
          type: "HOLD",
          status: "PENDING",
          investedAt: null,
          investedAmount: null,
          detail: JSON.stringify({
            type: "HOLD",
            symbol: "INFY",
            exchange: "NSE",
            quantity: 1,
            averageCost: 1400,
            investedAmount: 1400,
            latestPrice: 1440,
            marketValue: 1440,
            unrealizedPnl: 40,
            unrealizedPnlPct: 2.86,
            dayChange: 2,
            dayChangePnl: 2,
            dayChangePct: 0.14,
            portfolioAllocation: 10,
            originalThesis: "Swing trading holding thesis intact",
            currentSignal: "HOLD",
            updatedStopLoss: 1316,
            exitConditions: ["Stop hit"],
            reasonsToHold: ["Solid momentum"],
            conditionsToChange: ["Target hit"],
          }),
        },
      ],
    };

    const run = formatPersistedRun(rawRecord);
    expect(run.recommendations).toHaveLength(1);
    const hold = run.recommendations[0] as any;
    expect(hold.type).toBe("HOLD");
    expect(hold.symbol).toBe("INFY");
    expect(hold.averageCost).toBe(1400);
    expect(hold.investedAmount).toBe(1400);
    expect(hold.latestPrice).toBe(1440);
    expect(hold.unrealizedPnl).toBe(40);
    expect(hold.unrealizedPnlPct).toBe(2.86);
    expect(hold.dayChange).toBe(2);
    expect(hold.dayChangePnl).toBe(2);
    expect(hold.dayChangePct).toBe(0.14);
    expect(hold.entryPrice).toBe(1400);
    expect(hold.targetPrice).toBe(1512);
    expect(hold.stopLoss).toBe(1316);
    expect(hold.rationale).toBe("Solid momentum");
  });

  it("dynamically synchronizes stale HOLD item cost basis using liveStocks", () => {
    const rawRecord = {
      id: "run-hold-stale",
      marketSessionDate: new Date("2026-11-20T00:00:00.000Z"),
      marketRegime: "BULLISH",
      financialPhase: "WEALTH_BUILDING",
      capitalAllocation: "{}",
      dataQuality: "VALID",
      strategyVersions: "{}",
      candidateCount: 1,
      eligibleCount: 1,
      rejections: "[]",
      warnings: "[]",
      aiExplanation: "Stale hold test",
      status: "COMPLETE",
      pipelineDurationMs: 150,
      createdAt: new Date("2026-11-20T04:14:52.943Z"),
      items: [
        {
          id: "item-hold-stale-1",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "HOLD",
          status: "PENDING",
          investedAt: null,
          investedAmount: null,
          detail: JSON.stringify({
            type: "HOLD",
            symbol: "ETERNAL",
            exchange: "NSE",
            quantity: 2,
            averageCost: 366.85, // Old stale price from daily cron
            latestPrice: 362.75,
            marketValue: 725.5,
            unrealizedPnl: -8.2, // Old stale day fluctuation
            unrealizedPnlPct: -1.12,
          }),
        },
      ],
    };

    const liveStocks = [
      {
        symbol: "ETERNAL",
        currentQuantity: 2,
        currentPrice: 366.85,
        avgBuyPrice: 343,
        investedAmount: 686,
      },
    ];

    const run = formatPersistedRun(rawRecord, undefined, liveStocks);
    expect(run.recommendations).toHaveLength(1);
    const hold = run.recommendations[0] as any;
    expect(hold.averageCost).toBe(343);
    expect(hold.investedAmount).toBe(686);
    expect(hold.unrealizedPnl).toBe(39.5);
    expect(hold.unrealizedPnlPct).toBe(5.76);
  });

  it("filters out SELL and HOLD items when stock is sold (not in liveStocks or status is SOLD)", () => {
    const rawRecord = {
      id: "run-sold-filter",
      marketSessionDate: new Date("2026-12-05T00:00:00.000Z"),
      marketRegime: "NEUTRAL",
      financialPhase: "WEALTH_BUILDING",
      capitalAllocation: "{}",
      dataQuality: "VALID",
      strategyVersions: "{}",
      candidateCount: 1,
      eligibleCount: 1,
      rejections: "[]",
      warnings: "[]",
      aiExplanation: null,
      status: "COMPLETE",
      pipelineDurationMs: 100,
      createdAt: new Date("2026-12-05T04:14:52.943Z"),
      items: [
        {
          id: "item-sell-eternal",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "SELL",
          status: "PENDING",
          detail: JSON.stringify({
            type: "SELL",
            symbol: "ETERNAL",
            exchange: "NSE",
            heldQuantity: 2,
            sellQuantity: 2,
            isFullExit: true,
            latestPrice: 340,
            reason: "Stop-loss breached",
            trigger: "STOP_LOSS",
            urgency: "IMMEDIATE",
          }),
        },
        {
          id: "item-hold-infy",
          symbol: "INFY",
          exchange: "NSE",
          type: "HOLD",
          status: "PENDING",
          detail: JSON.stringify({
            type: "HOLD",
            symbol: "INFY",
            exchange: "NSE",
            quantity: 3,
            averageCost: 1500,
            latestPrice: 1550,
          }),
        },
      ],
    };

    // When all holdings are sold (liveStocks is empty array), both SELL and HOLD disappear
    const emptyPortfolioRun = formatPersistedRun(rawRecord, undefined, []);
    expect(emptyPortfolioRun.recommendations).toHaveLength(0);

    // When only INFY remains (partial qty 2), ETERNAL SELL disappears and INFY HOLD updates to 2
    const partialPortfolioRun = formatPersistedRun(rawRecord, undefined, [
      { symbol: "INFY", currentQuantity: 2, currentPrice: 1550, avgBuyPrice: 1500, investedAmount: 3000 },
    ]);
    expect(partialPortfolioRun.recommendations).toHaveLength(1);
    expect(partialPortfolioRun.recommendations[0].symbol).toBe("INFY");
    expect((partialPortfolioRun.recommendations[0] as any).quantity).toBe(2);
  });

  it("keeps cross-session INVESTED BUY visible until it transitions to HOLD/SELL or is exited", () => {
    const thursdayEternalBuy = {
      id: "item-thu-eternal",
      symbol: "ETERNAL",
      exchange: "NSE",
      type: "BUY",
      status: "INVESTED",
      investedAt: new Date("2026-12-28T03:40:00.000Z"),
      investedAmount: 1000,
      detail: JSON.stringify({
        type: "BUY",
        symbol: "ETERNAL",
        exchange: "NSE",
        status: "INVESTED",
        quantity: 3,
        entryPrice: 333,
      }),
    };
    const olderEternalBuy = {
      ...thursdayEternalBuy,
      id: "item-old-eternal",
      investedAt: new Date("2026-12-20T03:40:00.000Z"),
    };
    const mondayItems = [
      {
        id: "item-mon-eternal",
        symbol: "ETERNAL",
        exchange: "NSE",
        type: "BUY",
        status: "INVESTED",
        investedAt: new Date("2026-12-28T04:45:00.000Z"),
        investedAmount: 1360,
        detail: JSON.stringify({ type: "BUY", symbol: "ETERNAL", exchange: "NSE", status: "INVESTED", quantity: 4, entryPrice: 340 }),
      },
      {
        id: "item-mon-icici",
        symbol: "ICICIBANK",
        exchange: "NSE",
        type: "BUY",
        status: "PENDING",
        detail: JSON.stringify({ type: "BUY", symbol: "ICICIBANK", exchange: "NSE", quantity: 1, entryPrice: 1200 }),
      },
    ];
    const heldStocks = [{ symbol: "ETERNAL", currentQuantity: 7, currentPrice: 340 }];

    // Still held and not yet HOLD/SELL -> keeps ALL distinct INVESTED BUY items even when current run also has an INVESTED BUY for same symbol
    const merged = mergeCrossSessionInvestedItems(mondayItems, [thursdayEternalBuy, olderEternalBuy], heldStocks);
    expect(merged.map((i) => i.id)).toEqual(["item-mon-eternal", "item-mon-icici", "item-thu-eternal", "item-old-eternal"]);

    // Once transitioned to HOLD -> stale past BUY is hidden
    const holdItems = [
      {
        id: "item-tue-eternal-hold",
        symbol: "ETERNAL",
        exchange: "NSE",
        type: "HOLD",
        status: "PENDING",
        detail: JSON.stringify({ type: "HOLD", symbol: "ETERNAL", exchange: "NSE", quantity: 3 }),
      },
    ];
    expect(mergeCrossSessionInvestedItems(holdItems, [thursdayEternalBuy], heldStocks).map((i) => i.id)).toEqual([
      "item-tue-eternal-hold",
    ]);

    // Once transitioned to SELL -> stale past BUY is hidden
    const sellItems = [
      {
        id: "item-wed-eternal-sell",
        symbol: "ETERNAL",
        exchange: "NSE",
        type: "SELL",
        status: "PENDING",
        detail: JSON.stringify({ type: "SELL", symbol: "ETERNAL", exchange: "NSE", sellQuantity: 3 }),
      },
    ];
    expect(mergeCrossSessionInvestedItems(sellItems, [thursdayEternalBuy], heldStocks).map((i) => i.id)).toEqual([
      "item-wed-eternal-sell",
    ]);

    // Once fully exited (not in liveStocks) -> stale past BUY is hidden
    expect(mergeCrossSessionInvestedItems([], [thursdayEternalBuy], [])).toHaveLength(0);

    // Works through formatPersistedRun end-to-end (consolidates INVESTED BUY rows for same symbol)
    const run = formatPersistedRun(
      {
        id: "run-mon",
        marketSessionDate: new Date("2026-12-28T00:00:00.000Z"),
        marketRegime: "BULLISH",
        financialPhase: "WEALTH_BUILDING",
        capitalAllocation: "{}",
        dataQuality: "VALID",
        strategyVersions: "{}",
        candidateCount: 2,
        eligibleCount: 2,
        rejections: "[]",
        warnings: "[]",
        aiExplanation: null,
        status: "COMPLETE",
        pipelineDurationMs: 100,
        createdAt: new Date("2026-12-28T04:40:00.000Z"),
        items: mondayItems,
      },
      undefined,
      heldStocks,
      [thursdayEternalBuy, olderEternalBuy],
    );
    expect(run.recommendations.map((r) => r.id)).toEqual([
      "item-mon-eternal",
      "item-mon-icici",
    ]);
    const consolidated = run.recommendations[0] as any;
    expect(consolidated.status).toBe("INVESTED");
    // 4 (mon @ 340 = 1360) + 3 (thu = 1000) + 2? (older had qty 3 = 1000) -> qty 10, invested 3360, avg 336
    expect(consolidated.quantity).toBe(10);
    expect(consolidated.investedAmount).toBe(3360);
    expect(consolidated.executedPrice).toBe(336);
  });

  it("never merges a PENDING BUY with an INVESTED BUY for the same symbol", () => {
    const run = formatPersistedRun({
      id: "run-mixed",
      marketSessionDate: new Date("2026-12-28T00:00:00.000Z"),
      marketRegime: "NEUTRAL",
      financialPhase: "EF_BUILDING",
      capitalAllocation: "{}",
      dataQuality: "VALID",
      strategyVersions: "{}",
      candidateCount: 2,
      eligibleCount: 2,
      rejections: "[]",
      warnings: "[]",
      aiExplanation: null,
      status: "COMPLETE",
      pipelineDurationMs: 100,
      createdAt: new Date("2026-12-28T04:40:00.000Z"),
      items: [
        {
          id: "item-inv",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "BUY",
          status: "INVESTED",
          investedAt: new Date("2026-12-28T03:40:00.000Z"),
          investedAmount: 1200,
          detail: JSON.stringify({
            type: "BUY",
            symbol: "ETERNAL",
            exchange: "NSE",
            status: "INVESTED",
            quantity: 3,
            entryPrice: 400,
            executedPrice: 400,
            brokerage: 7,
            totalDeduction: 1207,
          }),
        },
        {
          id: "item-pend",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "BUY",
          status: "PENDING",
          detail: JSON.stringify({
            type: "BUY",
            symbol: "ETERNAL",
            exchange: "NSE",
            status: "PENDING",
            quantity: 4,
            entryPrice: 405,
          }),
        },
      ],
    });
    expect(run.recommendations.map((r) => r.id)).toEqual(["item-inv", "item-pend"]);
    expect((run.recommendations[0] as any).quantity).toBe(3);
    expect((run.recommendations[1] as any).quantity).toBe(4);
  });

  describe("getCrossSessionInvestedItems — lifecycle filter", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("excludes old INVESTED BUY items that already entered a later HOLD/SELL lifecycle", async () => {
      vi.spyOn(prisma.stockRecommendationItem, "findMany").mockResolvedValue([
        {
          id: "item-thu-eternal",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "BUY",
          status: "INVESTED",
          investedAt: new Date("2026-12-28T03:41:58.559Z"),
          createdAt: new Date("2026-12-24T11:53:37.000Z"),
          detail: "{}",
        },
        {
          id: "item-oct-eternal",
          symbol: "ETERNAL",
          exchange: "NSE",
          type: "BUY",
          status: "INVESTED",
          investedAt: new Date("2026-10-30T06:24:27.829Z"),
          createdAt: new Date("2026-10-30T04:14:52.000Z"),
          detail: "{}",
        },
        {
          id: "item-new-symbol",
          symbol: "TCS",
          exchange: "NSE",
          type: "BUY",
          status: "INVESTED",
          investedAt: new Date("2026-12-28T04:00:00.000Z"),
          createdAt: new Date("2026-12-28T03:00:00.000Z"),
          detail: "{}",
        },
      ] as any);

      vi.spyOn(prisma.stockRecommendationItem, "groupBy").mockResolvedValue([
        {
          symbol: "eternal",
          _max: { createdAt: new Date("2026-11-20T05:00:00.000Z") },
        },
      ] as any);

      const active = await getCrossSessionInvestedItems("run-mon");
      expect(active.map((i) => i.id)).toEqual(["item-thu-eternal", "item-new-symbol"]);
    });
  });

  describe("resolvePositionStartDate — reopened position clock", () => {
    it("resets stale pre-exit setupDate to the earliest post-exit INVESTED BUY", () => {
      const resolved = resolvePositionStartDate({
        setupDate: new Date("2026-10-30T00:00:00.000Z"),
        createdAt: new Date("2026-10-30T06:12:47.000Z"),
        lastSoldAt: new Date("2026-11-25T04:00:00.000Z"),
        activeBuyDates: [
          new Date("2026-10-30T06:24:27.000Z"),
          new Date("2026-12-28T03:41:58.559Z"),
          new Date("2026-12-28T04:45:30.338Z"),
        ],
        fallback: new Date("2026-12-30T11:00:00.000Z"),
      });
      expect(resolved.toISOString()).toBe("2026-12-28T03:41:58.559Z");
    });

    it("keeps current setupDate when there is no exit after it", () => {
      const current = new Date("2026-12-28T03:41:58.559Z");
      const resolved = resolvePositionStartDate({
        setupDate: current,
        createdAt: new Date("2026-10-30T06:12:47.000Z"),
        lastSoldAt: new Date("2026-11-25T04:00:00.000Z"),
        activeBuyDates: [current],
        fallback: new Date("2026-12-30T11:00:00.000Z"),
      });
      expect(resolved.toISOString()).toBe(current.toISOString());
    });
  });
});

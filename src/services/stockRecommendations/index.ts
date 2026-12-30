/**
 * stockRecommendations/index.ts — Recommendation Generation Engine.
 *
 * Daily orchestration pipeline for North Stock Intelligence.
 * Answers the core daily questions:
 * 1. How much money can safely be deployed? (via stockRisk capital allocation)
 * 2. What is the current macro market regime? (via stockAnalysis regime)
 * 3. Which eligible Indian stocks offer attractive risk-adjusted setups? (via stockStrategy)
 * 4. Which stocks to BUY, HOLD, or SELL with whole-share quantities and stop/target levels?
 * 5. Explainable rationale with strict risk controls and zero-forced-trade rule.
 */

import { prisma } from "../../lib/prisma";
import {
  DEFAULT_UNIVERSE_SYMBOLS,
  DATA_FRESHNESS_CONFIG,
  STRATEGY_CONFIGS,
  RISK_CONFIG,
  TRADING_COSTS,
  getSector,
  StrategyName,
} from "../../config/stockEngineDefaults";
import type {
  RecommendationRun,
  Recommendation,
  RecommendationStatus,
  BuyRecommendation,
  HoldRecommendation,
  SellRecommendation,
  MarketBar,
  StockIndicators,
  StockScore,
  CapitalAllocation,
} from "../../types/stockIntelligence";
import { getDataProviderStatus, fetchUniverseData, isStockTradingDay } from "../marketData";
import { updateBrokerBalanceBy } from "../balance";
import { detectMarketRegime } from "../stockAnalysis/regime";
import { computeIndicators } from "../stockAnalysis/indicators";
import { computeStockScore, screenUniverse } from "../stockAnalysis/scoring";
import {
  calculateCapitalAllocation,
  calculatePortfolioRiskSnapshot,
  calculatePositionSize,
} from "../stockRisk";
import {
  evaluateStockStrategies,
  selectBestBuySignal,
  evaluateExitRules,
} from "../stockStrategy";
import { generateAiRecommendationExplanation } from "./aiAdvisor";
import { scoutAiStockCandidates } from "./aiScout";

/**
 * Run the daily Stock Intelligence recommendation pipeline.
 */
export async function generateDailyRecommendations(options?: {
  symbols?: string[];
  forceRerun?: boolean;
}): Promise<RecommendationRun> {
  const startTime = Date.now();
  const now = new Date();

  // Session date in IST (YYYY-MM-DD)
  const sessionDateStr = now.toLocaleDateString("en-CA", {
    timeZone: DATA_FRESHNESS_CONFIG.exchangeTimezone,
  });
  const sessionDateObj = new Date(sessionDateStr);

  // Check whether today is an official stock trading day (open market session)
  const tradingDayCheck = isStockTradingDay(now);

  // Check if a run already exists for today's market session
  const existingRun = await prisma.stockRecommendationRun.findUnique({
    where: { marketSessionDate: sessionDateObj },
    include: { items: true },
  });

  if (existingRun) {
    // On non-trading days (weekends or exchange holidays) or when forceRerun is false,
    // return the persisted run as-is. Otherwise re-evaluate independently from today's
    // market state, deployable budget, and existing holdings.
    if (!options?.forceRerun || !tradingDayCheck.isTradingDay) {
      return formatPersistedRun(existingRun);
    }
  }

  // If today is NOT a trading day (weekend or exchange holiday) and no run was previously persisted for today:
  if (!tradingDayCheck.isTradingDay) {
    // Return the latest active trading session run from history
    const latestRun = await prisma.stockRecommendationRun.findFirst({
      orderBy: { marketSessionDate: "desc" },
      include: { items: true },
    });
    if (latestRun) {
      return formatPersistedRun(latestRun);
    }
  }

  const warnings: string[] = [];
  const rejections: Array<{ symbol: string; reason: string }> = [];

  // 1. Data Provider Health & Status
  const providerStatus = await getDataProviderStatus();
  if (!providerStatus.isHealthy) {
    warnings.push(`Market data provider reporting issues: ${providerStatus.lastError ?? "Unknown error"}`);
  }

  // 2. Market Regime Classification
  const marketRegime = await detectMarketRegime();

  // 3. Personal Finance Capital Allocation
  const capitalAllocation = await calculateCapitalAllocation(marketRegime);
  if (capitalAllocation.warnings.length > 0) {
    warnings.push(...capitalAllocation.warnings);
  }

  // 4. Portfolio Risk Snapshot
  const riskSnapshot = await calculatePortfolioRiskSnapshot();

  // 5. Stock Universe Screening (Base Universe + AI Scouted Equities)
  const baseSymbols = options?.symbols ?? DEFAULT_UNIVERSE_SYMBOLS.slice(0, 30);
  const aiScoutedMap = new Map<string, string>();

  // If capital is deployable and regime allows purchases, scout up to 10 additional AI candidate equities
  if (
    capitalAllocation.eligibleNewPurchaseBudget > 0 &&
    riskSnapshot.drawdownStatus !== "HALTED" &&
    riskSnapshot.drawdownStatus !== "RESTRICTED" &&
    marketRegime !== "BEARISH" &&
    marketRegime !== "DATA_UNRELIABLE"
  ) {
    try {
      const aiScouted = await scoutAiStockCandidates({
        marketRegime,
        financialPhase: capitalAllocation.financialPhase,
        deployableBudget: capitalAllocation.eligibleNewPurchaseBudget,
        existingSymbols: baseSymbols,
      });

      for (const sc of aiScouted) {
        aiScoutedMap.set(sc.symbol.toUpperCase(), sc.thesis);
      }
    } catch (err) {
      warnings.push(`AI Stock Scout encountered error: ${String(err)}`);
    }
  }

  const symbolsToAnalyze = Array.from(new Set([...baseSymbols, ...Array.from(aiScoutedMap.keys())]));

  // Auto-seed initial historical market bars if database is fresh
  const existingBarCount = await prisma.stockMarketBar.count();
  if (existingBarCount < 50) {
    try {
      await fetchUniverseData(symbolsToAnalyze.slice(0, 15), "NSE", 250);
    } catch (err) {
      warnings.push(`Initial market data auto-fetch encountered error: ${String(err)}`);
    }
  }

  const screeningResults = await screenUniverse(symbolsToAnalyze);

  const eligibleCandidates: Array<{
    symbol: string;
    bars: MarketBar[];
    indicators: StockIndicators;
    score: StockScore;
  }> = [];

  for (const screen of screeningResults) {
    if (screen.status === "INELIGIBLE") {
      rejections.push({
        symbol: screen.symbol,
        reason: screen.reasons.join("; "),
      });
      continue;
    }

    // Load most recent bars for indicator calculation (last 220 trading days)
    const rawBars = (
      await prisma.stockMarketBar.findMany({
        where: { symbol: screen.symbol },
        orderBy: { date: "desc" },
        take: 220,
      })
    ).reverse();

    if (rawBars.length < 50) {
      rejections.push({
        symbol: screen.symbol,
        reason: `Insufficient market bars (${rawBars.length}/50 minimum required)`,
      });
      continue;
    }

    const bars: MarketBar[] = rawBars.map((b) => ({
      symbol: b.symbol,
      exchange: b.exchange,
      date: b.date.toISOString().slice(0, 10),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      adjustedClose: b.adjustedClose,
      volume: b.volume,
      provider: b.provider,
      retrievedAt: b.retrievedAt,
      quality: b.quality as MarketBar["quality"],
    }));

    const indicators = computeIndicators(screen.symbol, bars);
    const score = computeStockScore(indicators, marketRegime, sessionDateStr);

    eligibleCandidates.push({
      symbol: screen.symbol,
      bars,
      indicators,
      score,
    });
  }

  // 6. Generate Candidate Buy Recommendations
  const buyRecommendations: BuyRecommendation[] = [];
  const canMakePurchases =
    capitalAllocation.eligibleNewPurchaseBudget > 0 &&
    riskSnapshot.drawdownStatus !== "HALTED" &&
    riskSnapshot.drawdownStatus !== "RESTRICTED" &&
    marketRegime !== "BEARISH" &&
    marketRegime !== "DATA_UNRELIABLE";

  if (!canMakePurchases) {
    warnings.push(
      `New purchases blocked by safety controls: ${capitalAllocation.bindingConstraint || `Regime is ${marketRegime}`}`,
    );
  } else {
    const totalDeployableBudget = capitalAllocation.eligibleNewPurchaseBudget;

    interface BuySetupCandidate {
      cand: (typeof eligibleCandidates)[0];
      bestBuy: NonNullable<ReturnType<typeof selectBestBuySignal>> & {
        entryPrice: number;
        stopLoss: number;
      };
      latestBar: MarketBar;
    }

    const viableCandidates: BuySetupCandidate[] = [];

    for (const cand of eligibleCandidates) {
      const latestBar = cand.bars[cand.bars.length - 1];
      const signals = evaluateStockStrategies(
        cand.symbol,
        cand.indicators,
        cand.score,
        latestBar,
        marketRegime,
      );

      const bestBuy = selectBestBuySignal(signals);
      if (!bestBuy || bestBuy.entryPrice === null || bestBuy.stopLoss === null) {
        continue;
      }

      // If price of 1 whole share exceeds total deployable budget, it cannot be afforded
      if (bestBuy.entryPrice > totalDeployableBudget) {
        rejections.push({
          symbol: cand.symbol,
          reason: `Entry price ₹${bestBuy.entryPrice.toFixed(2)} for 1 share exceeds total deployable budget ₹${totalDeployableBudget.toFixed(2)}`,
        });
        continue;
      }

      viableCandidates.push({
        cand,
        bestBuy: bestBuy as NonNullable<ReturnType<typeof selectBestBuySignal>> & {
          entryPrice: number;
          stopLoss: number;
        },
        latestBar,
      });
    }

    // Sort viable candidates by score descending and take up to 3 high-conviction setups
    viableCandidates.sort((a, b) => b.cand.score.totalScore - a.cand.score.totalScore);
    let activeCandidates = viableCandidates.slice(0, 3);

    // Iterative sizing & redistribution loop:
    // If any candidate's calculated position cannot afford at least 1 whole share,
    // remove it, log rejection, and redistribute its capital across the remaining active candidates!
    let finalSized: Array<{
      item: BuySetupCandidate;
      sizing: ReturnType<typeof calculatePositionSize>;
    }> = [];

    while (activeCandidates.length > 0) {
      let allPassed = true;
      const currentPassSized: typeof finalSized = [];
      const failedIndices: number[] = [];

      // Evenly divide available budget across active candidates
      const budgetPerStock = totalDeployableBudget / activeCandidates.length;
      const portfolioBase = Math.max(10000, riskSnapshot.currentEquity);
      const allocatedSectorValue = new Map<string, number>();
      let newSlotsUsed = 0;

      for (let i = 0; i < activeCandidates.length; i++) {
        const item = activeCandidates[i];
        const sym = item.cand.symbol;
        const sector = getSector(sym);
        const existingPositionExposure = riskSnapshot.positionConcentration[sym] ?? 0;
        const existingSectorExposure = riskSnapshot.sectorConcentration[sector] ?? 0;
        const priorAllocatedSectorPct = ((allocatedSectorValue.get(sector) ?? 0) / portfolioBase) * 100;
        const isAlreadyHeld = existingPositionExposure > 0;

        const sizing = calculatePositionSize(
          sym,
          item.bestBuy.entryPrice,
          item.bestBuy.stopLoss,
          budgetPerStock,
          portfolioBase,
          existingSectorExposure + priorAllocatedSectorPct,
          riskSnapshot.openPositionCount + (isAlreadyHeld ? 0 : newSlotsUsed),
          existingPositionExposure,
        );

        if (sizing.finalQuantity < 1 || sizing.rejectedReason !== null) {
          rejections.push({
            symbol: sym,
            reason: `Allocated budget ₹${budgetPerStock.toFixed(2)} cannot fund 1 whole share (@ ₹${item.bestBuy.entryPrice.toFixed(2)}) under risk limits (${sizing.rejectedReason ?? "insufficient budget"}). Removed from suggestions; capital redistributed to other candidate stocks.`,
          });
          failedIndices.push(i);
          allPassed = false;
        } else {
          if (!isAlreadyHeld) newSlotsUsed++;
          allocatedSectorValue.set(sector, (allocatedSectorValue.get(sector) ?? 0) + sizing.estimatedCapital);
          currentPassSized.push({ item, sizing });
        }
      }

      if (allPassed) {
        finalSized = currentPassSized;
        break;
      }

      if (failedIndices.length === activeCandidates.length) {
        // If ALL active candidates failed, the budget is spread too thin across too many stocks.
        // Drop the lowest conviction candidate (the last one) and retry with the remaining higher-priority candidates.
        const dropped = activeCandidates.pop();
        if (dropped) {
          rejections.push({
            symbol: dropped.cand.symbol,
            reason: `Budget ₹${totalDeployableBudget.toFixed(2)} spread across ${failedIndices.length} stocks could not fund minimum positions. Dropped lowest-conviction candidate to concentrate capital on higher-scoring setups.`,
          });
        }
      } else {
        // Drop only the specific failing candidates and redistribute among those that passed
        activeCandidates = activeCandidates.filter((_, idx) => !failedIndices.includes(idx));
      }

      if (activeCandidates.length === 0) {
        finalSized = [];
        break;
      }
    }

    // If active candidates were sized and there is leftover budget due to integer share rounding:
    // Top up whole shares while strictly enforcing single-stock (15%), sector (30%), and risk caps.
    if (finalSized.length > 0) {
      const portfolioBase = Math.max(10000, riskSnapshot.currentEquity);
      const maxPosCapital = portfolioBase * (RISK_CONFIG.maxSinglePositionPct / 100);
      const maxSectorCapital = portfolioBase * (RISK_CONFIG.maxSectorConcentrationPct / 100);
      const allocatedSectorValue = new Map<string, number>();

      for (const s of finalSized) {
        const sector = getSector(s.item.cand.symbol);
        allocatedSectorValue.set(sector, (allocatedSectorValue.get(sector) ?? 0) + s.sizing.finalQuantity * s.item.bestBuy.entryPrice);
      }

      const usedCapital = finalSized.reduce(
        (sum, s) => sum + s.sizing.finalQuantity * s.item.bestBuy.entryPrice + s.sizing.estimatedCosts,
        0,
      );
      let leftover = totalDeployableBudget - usedCapital;

      for (const s of finalSized) {
        if (leftover <= 0) break;
        const sym = s.item.cand.symbol;
        const sector = getSector(sym);
        const price = s.item.bestBuy.entryPrice;
        if (leftover < price) continue;

        const existingPosVal = portfolioBase * ((riskSnapshot.positionConcentration[sym] ?? 0) / 100);
        const existingSectorVal = portfolioBase * ((riskSnapshot.sectorConcentration[sector] ?? 0) / 100);
        const currentAllocatedSectorVal = allocatedSectorValue.get(sector) ?? 0;

        const addByBudget = Math.floor(leftover / price);
        const addByPos = Math.floor(Math.max(0, maxPosCapital - existingPosVal - s.sizing.finalQuantity * price) / price);
        const addBySector = Math.floor(Math.max(0, maxSectorCapital - existingSectorVal - currentAllocatedSectorVal) / price);
        const addByRisk = Math.max(0, s.sizing.riskBasedQuantity - s.sizing.finalQuantity);
        const addShares = Math.min(addByBudget, addByPos, addBySector, addByRisk);

        if (addShares > 0) {
          const addedCapital = addShares * price;
          s.sizing.finalQuantity += addShares;
          s.sizing.estimatedCapital = s.sizing.finalQuantity * price;
          s.sizing.estimatedCosts = TRADING_COSTS.estimateBuyCost(s.sizing.estimatedCapital);
          s.sizing.allocationPct = Math.round(((existingPosVal + s.sizing.estimatedCapital) / portfolioBase) * 10000) / 100;
          s.sizing.sectorExposurePct = Math.round(((existingSectorVal + currentAllocatedSectorVal + addedCapital) / portfolioBase) * 10000) / 100;
          allocatedSectorValue.set(sector, currentAllocatedSectorVal + addedCapital);
          leftover -= addedCapital;
        }
      }
    }

    for (const { item, sizing } of finalSized) {
      const estimatedCapital = sizing.finalQuantity * item.bestBuy.entryPrice;
      const estimatedCosts = TRADING_COSTS.estimateBuyCost(estimatedCapital);

      buyRecommendations.push({
        type: "BUY",
        symbol: item.cand.symbol,
        exchange: "NSE",
        timestamp: now,
        latestPrice: item.latestBar.close,
        latestPriceTimestamp: item.latestBar.retrievedAt,
        dataSource: item.latestBar.provider,
        strategy: item.bestBuy.strategy,
        strategyVersion: item.bestBuy.strategyVersion,
        score: item.cand.score,
        entryPrice: item.bestBuy.entryPrice,
        entryCondition: item.bestBuy.entryCondition,
        quantity: sizing.finalQuantity,
        estimatedCapital: Number(estimatedCapital.toFixed(2)),
        estimatedCosts: Number(estimatedCosts.toFixed(2)),
        stopLoss: item.bestBuy.stopLoss,
        targetPrice: item.bestBuy.targetPrice,
        trailingExitRules: `Trail stop to breakeven after +1.8x ATR gain. Hard exit below ₹${item.bestBuy.stopLoss.toFixed(2)}.`,
        expectedHoldingDays: item.bestBuy.expectedHoldingDays,
        riskRewardRatio: item.bestBuy.riskRewardRatio ?? 1.6,
        portfolioAllocationAfter: sizing.allocationPct,
        sectorExposureAfter: sizing.sectorExposurePct,
        reasonsFor: item.bestBuy.reasons,
        reasonsAgainst: item.bestBuy.contraReasons,
        uncertainties: [
          `Market regime currently ${marketRegime}`,
          `Overnight gap risk: max allowed slippage ${RISK_CONFIG.gapSlippagePct}%`,
        ],
        cancellationConditions: item.bestBuy.cancellationConditions,
        maxChasePrice: item.bestBuy.maxChasePrice ?? item.bestBuy.entryPrice * 1.015,
        isAiDiscovered: aiScoutedMap.has(item.cand.symbol.toUpperCase()),
        aiThesis: aiScoutedMap.get(item.cand.symbol.toUpperCase()),
      });
    }
  }

  // 7. Evaluate Existing Portfolio Holdings for HOLD / SELL
  const holdRecommendations: HoldRecommendation[] = [];
  const sellRecommendations: SellRecommendation[] = [];

  // Exclude symbols that were recommended or bought today as fresh swing entries.
  // Today's buys are evaluated for HOLD/SELL starting on the subsequent market day.
  const todayBoughtSymbols = new Set(buyRecommendations.map((b) => b.symbol.toUpperCase()));
  if (existingRun) {
    for (const item of existingRun.items) {
      if (item.type === "BUY" && item.status === "INVESTED") {
        todayBoughtSymbols.add(item.symbol.toUpperCase());
      }
    }
  }

  const existingStocks = await prisma.stock.findMany();
  for (const st of existingStocks) {
    if (st.currentQuantity <= 0) continue;
    if (todayBoughtSymbols.has(st.symbol.toUpperCase())) continue;

    // Load historical bars for this held stock to compute technical indicators (ATR14 for trailing stop, SMA50)
    const allBars = await prisma.stockMarketBar.findMany({
      where: { symbol: st.symbol },
      orderBy: { date: "asc" },
    });
    const latestBar = allBars.length > 0 ? allBars[allBars.length - 1] : null;
    const previousBar = allBars.length > 1 ? allBars[allBars.length - 2] : null;

    const currentPrice = latestBar ? latestBar.close : (st.currentPrice ?? 100);

    const marketBars: MarketBar[] = allBars.map((b) => ({
      symbol: b.symbol,
      exchange: b.exchange,
      date: b.date.toISOString().slice(0, 10),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      adjustedClose: b.adjustedClose,
      volume: b.volume,
      provider: b.provider,
      retrievedAt: b.retrievedAt,
      quality: b.quality as MarketBar["quality"],
    }));

    const indicators = allBars.length >= 14 ? computeIndicators(st.symbol, marketBars) : null;

    // Resolve true cost basis (average buy price and invested capital):
    // 1. Direct field on Stock model
    // 2. Historical INVESTED recommendation items for this symbol
    // 3. Fallback to currentPrice if unrecorded
    let avgCost = st.avgBuyPrice != null && st.avgBuyPrice > 0 ? st.avgBuyPrice : 0;
    let totalInvested = st.investedAmount != null && st.investedAmount > 0 ? st.investedAmount : 0;

    if (avgCost <= 0) {
      const historicalInvestments = await prisma.stockRecommendationItem.findMany({
        where: {
          symbol: { equals: st.symbol, mode: "insensitive" },
          status: "INVESTED",
        },
      });

      if (historicalInvestments.length > 0) {
        let totalQtyInvested = 0;
        let totalCostInvested = 0;
        for (const item of historicalInvestments) {
          try {
            const detail = JSON.parse(item.detail || "{}");
            const q = Number(detail.quantity || 0);
            const val = Number(item.investedAmount || detail.investedAmount || detail.tradeValue || 0);
            if (q > 0 && val > 0) {
              totalQtyInvested += q;
              totalCostInvested += val;
            }
          } catch {
            // ignore malformed JSON
          }
        }
        if (totalQtyInvested > 0 && totalCostInvested > 0) {
          avgCost = Number((totalCostInvested / totalQtyInvested).toFixed(2));
          totalInvested = Number((avgCost * st.currentQuantity).toFixed(2));
          // Backfill stock record so subsequent lookups are fast
          prisma.stock.update({
            where: { id: st.id },
            data: { avgBuyPrice: avgCost, investedAmount: totalInvested },
          }).catch(() => {});
        }
      }
    }

    if (avgCost <= 0) {
      avgCost = st.currentPrice ?? currentPrice;
      totalInvested = avgCost * st.currentQuantity;
    }

    if (totalInvested <= 0) {
      totalInvested = avgCost * st.currentQuantity;
    }

    const marketVal = currentPrice * st.currentQuantity;
    const unrealizedPnl = marketVal - totalInvested;
    const unrealizedPct = totalInvested > 0 ? (unrealizedPnl / totalInvested) * 100 : 0;

    // 1-Day change against previous session close
    const prevClose = previousBar ? previousBar.close : currentPrice;
    const dayChange = currentPrice - prevClose;
    const dayChangePnl = dayChange * st.currentQuantity;
    const dayChangePct = prevClose > 0 ? (dayChange / prevClose) * 100 : 0;

    // Determine current position cycle start date (ignoring stale dates from closed trades)
    const [lastSoldItem, investedBuys] = await Promise.all([
      prisma.stockRecommendationItem.findFirst({
        where: {
          symbol: { equals: st.symbol, mode: "insensitive" },
          type: "SELL",
          status: "SOLD",
        },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
      prisma.stockRecommendationItem.findMany({
        where: {
          symbol: { equals: st.symbol, mode: "insensitive" },
          type: "BUY",
          status: "INVESTED",
        },
        select: { investedAt: true, createdAt: true },
      }),
    ]);

    const positionStartDate = resolvePositionStartDate({
      setupDate: st.setupDate ? new Date(st.setupDate) : null,
      createdAt: st.createdAt ? new Date(st.createdAt) : null,
      lastSoldAt: lastSoldItem?.createdAt ?? null,
      activeBuyDates: investedBuys.map((b) => b.investedAt ?? b.createdAt),
      fallback: now,
    });

    // Self-heal stale setupDate on reopened Stock rows
    if (lastSoldItem && (!st.setupDate || new Date(st.setupDate).getTime() <= lastSoldItem.createdAt.getTime())) {
      prisma.stock.update({
        where: { id: st.id },
        data: { setupDate: positionStartDate },
      }).catch(() => {});
    }

    const holdingDays = Math.max(1, Math.round((now.getTime() - positionStartDate.getTime()) / (1000 * 60 * 60 * 24)));

    // Determine previous established stop loss for THIS position cycle only (ratchet rule)
    const initialStop = Number((avgCost * 0.94).toFixed(2));
    let establishedStop = initialStop;
    const lastHoldItem = await prisma.stockRecommendationItem.findFirst({
      where: {
        symbol: { equals: st.symbol, mode: "insensitive" },
        type: "HOLD",
        createdAt: { gte: positionStartDate },
      },
      orderBy: { createdAt: "desc" },
    });
    if (lastHoldItem?.detail) {
      try {
        const parsedHold = JSON.parse(lastHoldItem.detail);
        if (parsedHold.updatedStopLoss && parsedHold.updatedStopLoss > initialStop) {
          establishedStop = parsedHold.updatedStopLoss;
        }
      } catch {}
    }

    const targetPrice = Number((avgCost * 1.08).toFixed(2)); // 8% initial target proxy

    // Evaluate exit rules with real technical indicators
    const exitEval = evaluateExitRules(
      st.symbol,
      avgCost,
      currentPrice,
      establishedStop,
      targetPrice,
      holdingDays,
      STRATEGY_CONFIGS.TREND_PULLBACK.maxHoldingDays,
      indicators,
      marketRegime,
    );

    const finalStopLoss = Math.max(establishedStop, exitEval.updatedStopLoss ?? establishedStop, initialStop);

    if (exitEval.action === "SELL") {
      sellRecommendations.push({
        type: "SELL",
        symbol: st.symbol,
        exchange: st.exchange,
        timestamp: now,
        heldQuantity: Math.floor(st.currentQuantity),
        sellQuantity: Math.floor(st.currentQuantity),
        isFullExit: true,
        latestPrice: currentPrice,
        latestPriceTimestamp: latestBar?.retrievedAt ?? now,
        averageCost: Number(avgCost.toFixed(2)),
        entryPrice: Number(avgCost.toFixed(2)),
        targetPrice,
        stopLoss: finalStopLoss,
        rationale: exitEval.reason,
        realizedPnlEstimate: Number(unrealizedPnl.toFixed(2)),
        reason: exitEval.reason,
        trigger: exitEval.trigger,
        estimatedCosts: Math.ceil(marketVal * 0.001 + 15.93),
        urgency: exitEval.urgency,
      });
    } else {
      holdRecommendations.push({
        type: "HOLD",
        symbol: st.symbol,
        exchange: st.exchange,
        timestamp: now,
        quantity: Math.floor(st.currentQuantity),
        averageCost: Number(avgCost.toFixed(2)),
        entryPrice: Number(avgCost.toFixed(2)),
        targetPrice,
        stopLoss: finalStopLoss,
        rationale: exitEval.reason,
        investedAmount: Number(totalInvested.toFixed(2)),
        latestPrice: currentPrice,
        latestPriceTimestamp: latestBar?.retrievedAt ?? now,
        marketValue: Number(marketVal.toFixed(2)),
        unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
        unrealizedPnlPct: Number(unrealizedPct.toFixed(2)),
        dayChange: Number(dayChange.toFixed(2)),
        dayChangePnl: Number(dayChangePnl.toFixed(2)),
        dayChangePct: Number(dayChangePct.toFixed(2)),
        portfolioAllocation: riskSnapshot.currentEquity > 0
          ? Number(((marketVal / riskSnapshot.currentEquity) * 100).toFixed(1))
          : 0,
        originalThesis: "Swing trading holding thesis intact",
        currentSignal: exitEval.trigger,
        updatedStopLoss: finalStopLoss,
        exitConditions: [
          `Breach of stop level ₹${finalStopLoss.toFixed(2)}`,
          `Macro market regime deterioration to BEARISH`,
        ],
        reasonsToHold: [exitEval.reason],
        conditionsToChange: ["Stop-loss hit", "Target price reached"],
      });
    }
  }

  const allRecommendations: Recommendation[] = [
    ...buyRecommendations,
    ...holdRecommendations,
    ...sellRecommendations,
  ];

  // 8. AI Advisor Explanation Enrichment (non-blocking)
  let aiExplanation: string | null = null;
  try {
    aiExplanation = await generateAiRecommendationExplanation({
      marketRegime,
      financialPhase: capitalAllocation.financialPhase,
      capitalAllocation,
      riskSnapshot,
      recommendations: allRecommendations,
    });
  } catch (err) {
    console.warn("[recommendations] AI explanation generator fallback:", err);
    aiExplanation = generateFallbackAiExplanation({
      marketRegime,
      capitalAllocation,
      recommendations: allRecommendations,
    });
  }

  // 9. Persist Recommendation Run in Prisma
  const pipelineDurationMs = Date.now() - startTime;
  const savedRun = await prisma.stockRecommendationRun.upsert({
    where: { marketSessionDate: sessionDateObj },
    update: {
      marketRegime,
      financialPhase: capitalAllocation.financialPhase,
      capitalAllocation: JSON.stringify(capitalAllocation),
      dataQuality: providerStatus.isHealthy ? "VALID" : "PARTIAL",
      strategyVersions: JSON.stringify({
        TREND_PULLBACK: STRATEGY_CONFIGS.TREND_PULLBACK.version,
        MOMENTUM: STRATEGY_CONFIGS.MOMENTUM.version,
        RELATIVE_STRENGTH: STRATEGY_CONFIGS.RELATIVE_STRENGTH.version,
      }),
      candidateCount: symbolsToAnalyze.length,
      eligibleCount: eligibleCandidates.length,
      rejections: JSON.stringify(rejections),
      warnings: JSON.stringify(warnings),
      aiExplanation,
      status: "COMPLETE",
      pipelineDurationMs,
    },
    create: {
      marketSessionDate: sessionDateObj,
      marketRegime,
      financialPhase: capitalAllocation.financialPhase,
      capitalAllocation: JSON.stringify(capitalAllocation),
      dataQuality: providerStatus.isHealthy ? "VALID" : "PARTIAL",
      strategyVersions: JSON.stringify({
        TREND_PULLBACK: STRATEGY_CONFIGS.TREND_PULLBACK.version,
        MOMENTUM: STRATEGY_CONFIGS.MOMENTUM.version,
        RELATIVE_STRENGTH: STRATEGY_CONFIGS.RELATIVE_STRENGTH.version,
      }),
      candidateCount: symbolsToAnalyze.length,
      eligibleCount: eligibleCandidates.length,
      rejections: JSON.stringify(rejections),
      warnings: JSON.stringify(warnings),
      aiExplanation,
      status: "COMPLETE",
      pipelineDurationMs,
    },
  });

  // Re-create items, NEVER deleting items that have already been executed/invested!
  await prisma.stockRecommendationItem.deleteMany({
    where: {
      runId: savedRun.id,
      status: { not: "INVESTED" },
    },
  });

  const existingInvestedItems = await prisma.stockRecommendationItem.findMany({
    where: { runId: savedRun.id, status: "INVESTED" },
  });
  const investedSymbols = new Set(existingInvestedItems.map((i) => i.symbol.toUpperCase()));

  const newRecommendations = allRecommendations.filter(
    (rec) => !investedSymbols.has(rec.symbol.toUpperCase()),
  );

  for (const rec of newRecommendations) {
    await prisma.stockRecommendationItem.create({
      data: {
        runId: savedRun.id,
        symbol: rec.symbol,
        exchange: rec.exchange,
        type: rec.type,
        detail: JSON.stringify(rec),
      },
    });
  }

  return {
    id: savedRun.id,
    timestamp: now,
    marketSessionDate: sessionDateStr,
    marketRegime,
    financialPhase: capitalAllocation.financialPhase,
    capitalAllocation,
    dataQuality: providerStatus.isHealthy ? "VALID" : "PARTIAL",
    strategyVersions: {
      TREND_PULLBACK: STRATEGY_CONFIGS.TREND_PULLBACK.version,
      MOMENTUM: STRATEGY_CONFIGS.MOMENTUM.version,
      RELATIVE_STRENGTH: STRATEGY_CONFIGS.RELATIVE_STRENGTH.version,
    },
    recommendations: newRecommendations,
    candidateCount: symbolsToAnalyze.length,
    eligibleCount: eligibleCandidates.length,
    rejections,
    warnings,
    aiExplanation,
    status: "COMPLETE",
    pipelineDurationMs,
  };
}

type PersistedRecommendationItem = {
  id: string;
  symbol: string;
  exchange: string;
  type: string;
  detail: string;
  status?: string;
  investedAt?: Date | null;
  investedAmount?: number | null;
  createdAt?: Date;
};

/**
 * Resolve the start date of the current open position cycle so a re-bought
 * stock never inherits stale holdingDays or trailing stops from a closed trade.
 */
export function resolvePositionStartDate(params: {
  setupDate?: Date | null;
  createdAt?: Date | null;
  lastSoldAt?: Date | null;
  activeBuyDates: Date[];
  fallback: Date;
}): Date {
  const baseDate = params.setupDate ?? params.createdAt ?? null;
  const lastSoldTs = params.lastSoldAt?.getTime() ?? null;

  if (lastSoldTs !== null && (!baseDate || baseDate.getTime() <= lastSoldTs)) {
    const postExitBuys = params.activeBuyDates
      .filter((d) => d.getTime() > lastSoldTs)
      .sort((a, b) => a.getTime() - b.getTime());
    if (postExitBuys.length > 0) {
      return postExitBuys[0];
    }
  }

  return baseDate ?? params.fallback;
}

/**
 * Fetch INVESTED BUY items from other runs that have NOT yet moved into a later
 * HOLD/SELL lifecycle stage, so completed past trades never reappear when the
 * same symbol is bought again later.
 */
export async function getCrossSessionInvestedItems(
  excludeRunId: string,
): Promise<PersistedRecommendationItem[]> {
  const [items, lifecycleRows] = await Promise.all([
    prisma.stockRecommendationItem.findMany({
      where: {
        runId: { not: excludeRunId },
        type: "BUY",
        status: "INVESTED",
      },
      orderBy: [{ investedAt: "desc" }, { createdAt: "desc" }],
    }),
    prisma.stockRecommendationItem.groupBy({
      by: ["symbol"],
      where: { type: { in: ["HOLD", "SELL"] } },
      _max: { createdAt: true },
    }),
  ]);

  const latestLifecycleAt = new Map<string, number>();
  for (const row of lifecycleRows) {
    if (!row._max.createdAt) continue;
    const sym = row.symbol.toUpperCase();
    const ts = row._max.createdAt.getTime();
    const prev = latestLifecycleAt.get(sym);
    if (prev === undefined || ts > prev) {
      latestLifecycleAt.set(sym, ts);
    }
  }

  return items.filter((item) => {
    const lifecycleTs = latestLifecycleAt.get(item.symbol.toUpperCase());
    if (lifecycleTs === undefined) return true;
    const itemTs = (item.investedAt ?? item.createdAt)?.getTime() ?? 0;
    return itemTs > lifecycleTs;
  });
}

/**
 * Keep past INVESTED BUY items visible when the stock is still held and has not
 * yet transitioned to HOLD or SELL in the current run. Deduplicates by item ID
 * so distinct executed buys for the same symbol all remain visible.
 */
export function mergeCrossSessionInvestedItems(
  currentItems: PersistedRecommendationItem[],
  pastInvestedItems: PersistedRecommendationItem[],
  liveStocks?: Array<{ symbol: string; currentQuantity: number }>,
): PersistedRecommendationItem[] {
  const existingIds = new Set(currentItems.map((i) => i.id));
  const transitionedSymbols = new Set(
    currentItems
      .filter((i) => i.type === "HOLD" || i.type === "SELL")
      .map((i) => i.symbol.toUpperCase()),
  );
  const heldSymbols = liveStocks !== undefined
    ? new Set(liveStocks.filter((s) => s.currentQuantity > 0).map((s) => s.symbol.toUpperCase()))
    : null;

  const merged = [...currentItems];

  for (const item of pastInvestedItems) {
    if (item.type !== "BUY" || item.status !== "INVESTED") continue;
    if (existingIds.has(item.id)) continue;

    const sym = item.symbol.toUpperCase();
    // Hide stale BUY once it has transitioned to HOLD/SELL or position is closed
    if (transitionedSymbols.has(sym)) continue;
    if (heldSymbols !== null && !heldSymbols.has(sym)) continue;

    existingIds.add(item.id);
    merged.push(item);
  }

  return merged;
}

/**
 * Merge multiple INVESTED BUY items for the same symbol into one consolidated
 * display entry with summed quantities/amounts and weighted-average prices.
 * Leaves database rows untouched and never merges PENDING BUY items.
 */
export function consolidateInvestedBuys(recommendations: Recommendation[]): Recommendation[] {
  const round2 = (n: number) => Number(n.toFixed(2));
  const groups = new Map<string, BuyRecommendation[]>();

  for (const rec of recommendations) {
    if (rec.type === "BUY" && rec.status === "INVESTED") {
      const sym = rec.symbol.toUpperCase();
      const list = groups.get(sym) ?? [];
      list.push(rec);
      groups.set(sym, list);
    }
  }

  const emitted = new Set<string>();
  const result: Recommendation[] = [];

  for (const rec of recommendations) {
    if (rec.type !== "BUY" || rec.status !== "INVESTED") {
      result.push(rec);
      continue;
    }

    const sym = rec.symbol.toUpperCase();
    if (emitted.has(sym)) continue;
    emitted.add(sym);

    const group = groups.get(sym) ?? [rec];
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }

    const sorted = [...group].sort((a, b) => {
      const ta = a.investedAt ? new Date(a.investedAt).getTime() : 0;
      const tb = b.investedAt ? new Date(b.investedAt).getTime() : 0;
      return tb - ta;
    });
    const base = sorted[0];

    let totalQty = 0;
    let totalInvested = 0;
    let totalEstimatedCapital = 0;
    let weightedEntrySum = 0;
    let totalBrokerage = 0;
    let hasBrokerage = false;
    let totalEstimatedCosts = 0;
    let hasEstimatedCosts = false;
    let totalDeduction = 0;
    let hasDeduction = false;

    for (const item of sorted) {
      const recExtra = item as BuyRecommendation & {
        executedPrice?: number;
        tradeValue?: number;
        brokerage?: number;
        totalDeduction?: number;
      };
      const qty = Number(item.quantity || 0);
      const itemInvested = Number(
        item.investedAmount ?? recExtra.tradeValue ?? item.estimatedCapital ?? (recExtra.executedPrice ?? item.entryPrice ?? 0) * qty,
      );
      const itemEntry = Number(item.entryPrice ?? recExtra.executedPrice ?? 0);

      totalQty += qty;
      totalInvested += itemInvested;
      totalEstimatedCapital += Number(item.estimatedCapital ?? itemInvested);
      weightedEntrySum += itemEntry * qty;

      if (recExtra.brokerage != null) {
        totalBrokerage += Number(recExtra.brokerage);
        hasBrokerage = true;
      }
      if (item.estimatedCosts != null) {
        totalEstimatedCosts += Number(item.estimatedCosts);
        hasEstimatedCosts = true;
      }
      if (recExtra.totalDeduction != null) {
        totalDeduction += Number(recExtra.totalDeduction);
        hasDeduction = true;
      }
    }

    const weightedAvgExecuted = totalQty > 0 ? round2(totalInvested / totalQty) : undefined;
    const weightedAvgEntry = totalQty > 0 ? round2(weightedEntrySum / totalQty) : base.entryPrice;

    result.push({
      ...base,
      quantity: totalQty,
      entryPrice: weightedAvgEntry,
      investedAmount: round2(totalInvested),
      estimatedCapital: round2(totalEstimatedCapital),
      ...(weightedAvgExecuted !== undefined ? { executedPrice: weightedAvgExecuted, tradeValue: round2(totalInvested) } : {}),
      ...(hasBrokerage ? { brokerage: round2(totalBrokerage) } : {}),
      ...(hasEstimatedCosts ? { estimatedCosts: round2(totalEstimatedCosts) } : {}),
      ...(hasDeduction ? { totalDeduction: round2(totalDeduction) } : {}),
    } as Recommendation);
  }

  return result;
}
export function formatPersistedRun(
  record: {
    id: string;
    marketSessionDate: Date;
    marketRegime: string;
    financialPhase: string;
    capitalAllocation: string;
    dataQuality: string;
    strategyVersions: string;
    candidateCount: number;
    eligibleCount: number;
    rejections: string;
    warnings: string;
    aiExplanation: string | null;
    status: string;
    pipelineDurationMs: number;
    createdAt: Date;
    items: Array<PersistedRecommendationItem>;
  },
  liveCapitalAllocation?: CapitalAllocation,
  liveStocks?: Array<{
    symbol: string;
    currentQuantity: number;
    currentPrice: number | null;
    avgBuyPrice?: number | null;
    investedAmount?: number | null;
  }>,
  extraInvestedItems?: Array<PersistedRecommendationItem>,
): RecommendationRun {
  const sourceItems = extraInvestedItems?.length
    ? mergeCrossSessionInvestedItems(record.items || [], extraInvestedItems, liveStocks)
    : (record.items || []);

  const rawRecommendations: Recommendation[] = sourceItems
    .map((item): Recommendation | null => {
      const liveStock = liveStocks !== undefined
        ? liveStocks.find((s) => s.symbol.toUpperCase() === item.symbol.toUpperCase() && s.currentQuantity > 0)
        : undefined;

      // Filter out SELL recommendations already marked SOLD, or HOLD/SELL items whose live holding is now 0
      if (item.type === "SELL" && item.status === "SOLD") {
        return null;
      }
      if (liveStocks !== undefined && (item.type === "HOLD" || item.type === "SELL") && !liveStock) {
        return null;
      }

      try {
        const parsed = JSON.parse(item.detail) as Recommendation;
        let positionUpdates: Partial<HoldRecommendation> | Partial<SellRecommendation> = {};

        if (parsed.type === "HOLD" && liveStock) {
          const avgCost = (liveStock.avgBuyPrice != null && liveStock.avgBuyPrice > 0)
            ? liveStock.avgBuyPrice
            : (parsed.averageCost ?? (liveStock.currentPrice ?? 100));
          const totalInvested = (liveStock.investedAmount != null && liveStock.investedAmount > 0)
            ? liveStock.investedAmount
            : (avgCost * liveStock.currentQuantity);
          const currentPrice = parsed.latestPrice || (liveStock.currentPrice ?? avgCost);
          const marketVal = currentPrice * liveStock.currentQuantity;
          const unrealizedPnl = Number((marketVal - totalInvested).toFixed(2));
          const unrealizedPnlPct = totalInvested > 0 ? Number(((unrealizedPnl / totalInvested) * 100).toFixed(2)) : 0;

          positionUpdates = {
            quantity: Math.floor(liveStock.currentQuantity),
            averageCost: Number(avgCost.toFixed(2)),
            investedAmount: Number(totalInvested.toFixed(2)),
            marketValue: Number(marketVal.toFixed(2)),
            unrealizedPnl,
            unrealizedPnlPct,
          };
        } else if (parsed.type === "SELL" && liveStock) {
          const heldQty = Math.floor(liveStock.currentQuantity);
          const sellQty = Math.min(parsed.sellQuantity || heldQty, heldQty);
          positionUpdates = {
            heldQuantity: heldQty,
            sellQuantity: sellQty,
            isFullExit: sellQty >= heldQty,
          };
        }

        // Normalize entry/target/stop/rationale for HOLD & SELL so clients (incl. older mobile APKs) never show blank fields
        if (parsed.type === "HOLD" || parsed.type === "SELL") {
          const avgCostVal = (positionUpdates as { averageCost?: number }).averageCost
            ?? parsed.averageCost
            ?? (liveStock?.avgBuyPrice != null && liveStock.avgBuyPrice > 0 ? Number(liveStock.avgBuyPrice.toFixed(2)) : null)
            ?? null;
          const entryPrice = parsed.entryPrice ?? (avgCostVal != null && avgCostVal > 0 ? Number(avgCostVal.toFixed(2)) : null);
          const targetPrice = parsed.targetPrice ?? (avgCostVal != null && avgCostVal > 0 ? Number((avgCostVal * 1.08).toFixed(2)) : null);
          const stopLoss = parsed.stopLoss
            ?? (parsed.type === "HOLD" ? parsed.updatedStopLoss : null)
            ?? (avgCostVal != null && avgCostVal > 0 ? Number((avgCostVal * 0.94).toFixed(2)) : null);
          const rationale = parsed.rationale
            ?? (parsed.type === "SELL" ? parsed.reason : parsed.reasonsToHold?.[0])
            ?? null;

          positionUpdates = {
            ...positionUpdates,
            entryPrice,
            targetPrice,
            stopLoss,
            rationale,
          };
        }

        return {
          ...parsed,
          ...positionUpdates,
          id: item.id,
          status: (item.status as RecommendationStatus) || parsed.status || "PENDING",
          investedAt: item.investedAt != null ? item.investedAt : parsed.investedAt,
          investedAmount: (positionUpdates as { investedAmount?: number }).investedAmount
            ?? (item.investedAmount != null ? item.investedAmount : parsed.investedAmount),
        } as Recommendation;
      } catch {
        return {
          id: item.id,
          status: (item.status as RecommendationStatus) || "PENDING",
          investedAt: item.investedAt,
          investedAmount: item.investedAmount,
          type: item.type as "BUY" | "HOLD" | "SELL",
          symbol: item.symbol,
          exchange: item.exchange,
          timestamp: record.createdAt,
        } as unknown as Recommendation;
      }
    })
    .filter((rec): rec is Recommendation => rec !== null);

  const recommendations = consolidateInvestedBuys(rawRecommendations);

  let capitalAllocation: CapitalAllocation;
  if (liveCapitalAllocation) {
    capitalAllocation = liveCapitalAllocation;
  } else {
    try {
      capitalAllocation = typeof record.capitalAllocation === "string"
        ? JSON.parse(record.capitalAllocation)
        : record.capitalAllocation;
    } catch {
      capitalAllocation = {} as CapitalAllocation;
    }
  }

  let strategyVersions: Record<StrategyName, string>;
  try {
    strategyVersions = typeof record.strategyVersions === "string"
      ? JSON.parse(record.strategyVersions)
      : record.strategyVersions;
  } catch {
    strategyVersions = {} as Record<StrategyName, string>;
  }

  let rejections: Array<{ symbol: string; reason: string }>;
  try {
    rejections = typeof record.rejections === "string"
      ? JSON.parse(record.rejections)
      : record.rejections;
  } catch {
    rejections = [];
  }

  let warnings: string[];
  try {
    warnings = typeof record.warnings === "string"
      ? JSON.parse(record.warnings)
      : record.warnings;
  } catch {
    warnings = [];
  }

  return {
    id: record.id,
    timestamp: record.createdAt,
    marketSessionDate: record.marketSessionDate.toISOString().slice(0, 10),
    marketRegime: record.marketRegime as RecommendationRun["marketRegime"],
    financialPhase: record.financialPhase as RecommendationRun["financialPhase"],
    capitalAllocation,
    dataQuality: record.dataQuality as RecommendationRun["dataQuality"],
    strategyVersions,
    recommendations,
    candidateCount: record.candidateCount,
    eligibleCount: record.eligibleCount,
    rejections,
    warnings,
    aiExplanation: record.aiExplanation,
    status: record.status as RecommendationRun["status"],
    pipelineDurationMs: record.pipelineDurationMs,
  };
}

/**
 * Deterministic briefing fallback when AI model is unreachable.
 */
function generateFallbackAiExplanation(params: {
  marketRegime: string;
  capitalAllocation: { eligibleNewPurchaseBudget: number; bindingConstraint: string };
  recommendations: Recommendation[];
}): string {
  const buys = params.recommendations.filter((r) => r.type === "BUY");
  const sells = params.recommendations.filter((r) => r.type === "SELL");
  const holds = params.recommendations.filter((r) => r.type === "HOLD");

  return [
    `### North Stock Intelligence Briefing`,
    `**Market Regime**: ${params.marketRegime}`,
    `**Eligible Trading Capital**: ₹${params.capitalAllocation.eligibleNewPurchaseBudget.toLocaleString("en-IN")} (${params.capitalAllocation.bindingConstraint})`,
    `**Actions**: ${buys.length} Buy, ${holds.length} Hold, ${sells.length} Sell recommendations generated today.`,
    buys.length === 0
      ? `*Note: Capital preservation active — zero purchases forced when setups do not meet conservative criteria.*`
      : `*All recommendations include whole-share sizing, ATR stop-loss limits, and strict profit targets.*`,
  ].join("\n\n");
}

/**
 * Mark active SELL recommendation items for a symbol as SOLD once the position is exited.
 */
export async function markStockRecommendationsSold(params: {
  symbol: string;
  itemId?: string;
  remainingQuantity: number;
  soldQuantity?: number;
  executedPrice?: number;
  brokerage?: number;
}): Promise<number> {
  const recItemModel = (prisma as unknown as { stockRecommendationItem?: typeof prisma.stockRecommendationItem }).stockRecommendationItem;
  if (!recItemModel || params.remainingQuantity > 0) {
    return 0;
  }

  const nowIso = new Date().toISOString();
  const pendingSellItems = await recItemModel.findMany({
    where: {
      ...(params.itemId
        ? { OR: [{ id: params.itemId }, { symbol: { equals: params.symbol, mode: "insensitive" }, type: "SELL" }] }
        : { symbol: { equals: params.symbol, mode: "insensitive" }, type: "SELL" }),
      status: { not: "SOLD" },
    },
  });

  let updatedCount = 0;
  for (const item of pendingSellItems) {
    let detail: Record<string, unknown> = {};
    try {
      detail = JSON.parse(item.detail || "{}");
    } catch {
      detail = {};
    }

    await recItemModel.update({
      where: { id: item.id },
      data: {
        status: "SOLD",
        detail: JSON.stringify({
          ...detail,
          status: "SOLD",
          soldAt: nowIso,
          ...(params.executedPrice != null ? { executedPrice: params.executedPrice } : {}),
          ...(params.soldQuantity != null ? { soldQuantity: params.soldQuantity } : {}),
          ...(params.brokerage != null ? { brokerage: params.brokerage } : {}),
        }),
      },
    });
    updatedCount++;
  }

  return updatedCount;
}

/**
 * Execute a stock sale against the persisted Stock holding and reconcile SELL recommendation items.
 */
export async function executeStockSell(params: {
  itemId?: string;
  symbol?: string;
  quantity?: number;
  executedPrice?: number;
  brokerage?: number;
}) {
  let item = params.itemId
    ? await prisma.stockRecommendationItem.findUnique({ where: { id: params.itemId } })
    : null;

  if (!item && params.symbol) {
    item = await prisma.stockRecommendationItem.findFirst({
      where: { symbol: { equals: params.symbol, mode: "insensitive" }, type: "SELL" },
      orderBy: { createdAt: "desc" },
    });
  }

  let detail: Record<string, unknown> = {};
  if (item?.detail) {
    try {
      detail = JSON.parse(item.detail);
    } catch {
      detail = {};
    }
  }

  const symbol = item?.symbol || params.symbol || (detail.symbol as string);
  if (!symbol) {
    throw new Error("Symbol or recommendation item ID is required");
  }

  if (item && item.status === "SOLD") {
    return {
      ok: true,
      symbol,
      alreadySold: true,
      message: `Sell recommendation for ${symbol} has already been recorded as sold.`,
    };
  }

  const existingStock = await prisma.stock.findFirst({
    where: { symbol: { equals: symbol, mode: "insensitive" } },
  });

  const heldQty = existingStock?.currentQuantity ?? Number(detail.heldQuantity || detail.sellQuantity || 0);
  const requestedQty = Number(params.quantity || detail.sellQuantity || heldQty || 1);
  const sellQty = heldQty > 0 ? Math.min(requestedQty, heldQty) : requestedQty;

  if (!Number.isFinite(sellQty) || sellQty <= 0) {
    throw new Error(`Invalid sell quantity for ${symbol}`);
  }

  const fallbackPrice = Number(detail.latestPrice || existingStock?.currentPrice || existingStock?.avgBuyPrice || 0);
  const executedPrice = params.executedPrice != null && params.executedPrice > 0
    ? Number(params.executedPrice)
    : fallbackPrice;
  const tradeValue = Number((executedPrice * sellQty).toFixed(2));
  const brokerage = params.brokerage != null
    ? Number(params.brokerage)
    : TRADING_COSTS.estimateSellCost(tradeValue);
  const netProceeds = Math.max(0, Number((tradeValue - brokerage).toFixed(2)));

  let remainingQuantity = 0;
  if (existingStock) {
    remainingQuantity = Math.max(0, existingStock.currentQuantity - sellQty);
    const effectivePrice = executedPrice > 0 ? executedPrice : (existingStock.currentPrice ?? 0);
    const updatedWorth = remainingQuantity === 0
      ? 0
      : Number((remainingQuantity * effectivePrice).toFixed(2));
    const updatedInvested = remainingQuantity === 0
      ? 0
      : (existingStock.avgBuyPrice != null && existingStock.avgBuyPrice > 0
        ? Number((remainingQuantity * existingStock.avgBuyPrice).toFixed(2))
        : existingStock.investedAmount);

    const updatedMessageIds = [
      ...(existingStock.processedMessageIds || []),
      `trade:manual:SELL:${sellQty}:${Date.now()}`,
    ].slice(-40);

    await prisma.stock.update({
      where: { id: existingStock.id },
      data: {
        currentQuantity: remainingQuantity,
        ...(executedPrice > 0 ? { currentPrice: executedPrice } : {}),
        currentWorth: updatedWorth,
        investedAmount: updatedInvested,
        ...(remainingQuantity === 0 ? { setupDate: null } : {}),
        processedMessageIds: updatedMessageIds,
      },
    });
  }

  await markStockRecommendationsSold({
    symbol,
    itemId: item?.id,
    remainingQuantity,
    soldQuantity: sellQty,
    executedPrice,
    brokerage,
  });

  // Credit net sale proceeds to uninvested broker balance (Groww keeps proceeds until withdrawn)
  const brokerBalance = await updateBrokerBalanceBy(netProceeds);

  return {
    ok: true,
    symbol,
    executedPrice,
    quantity: sellQty,
    remainingQuantity,
    tradeValue,
    brokerage,
    netProceeds,
    ...(brokerBalance !== null ? { brokerBalance } : {}),
    message: `Recorded sale of ${sellQty} share${sellQty === 1 ? "" : "s"} of ${symbol} @ ₹${executedPrice.toFixed(2)} (Net: ₹${netProceeds.toFixed(2)}, Remaining: ${remainingQuantity}).`,
  };
}

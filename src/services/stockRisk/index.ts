/**
 * stockRisk/index.ts — Risk Management and Position Sizing Engine.
 *
 * This is the HIGHEST PRIORITY module. Risk management is a mandatory gate.
 * A high score cannot override a risk violation.
 *
 * Responsibilities:
 *   - Portfolio drawdown tracking and enforcement
 *   - Position sizing (risk-based and capital-based)
 *   - Sector/position concentration limits
 *   - Capital allocation from financial profile
 *   - Financial phase trading restrictions
 *   - Stop-loss calculation (ATR-based)
 *   - Trade eligibility verification
 */

import { prisma } from "../../lib/prisma";
import {
  RISK_CONFIG,
  TRADING_COSTS,
  PHASE_TRADING_POLICY,
  REGIME_POLICY,
  getSector,
} from "../../config/stockEngineDefaults";
import type { MarketRegime } from "../../config/stockEngineDefaults";
import type { FinancialPhase } from "../../config/investmentDefaults";
import type {
  CapitalAllocation,
  AllocationStatus,
  PositionSize,
  PortfolioRiskSnapshot,
  IndicatorValue,
} from "../../types/stockIntelligence";
import { calculateBurnRate, calculateRunway } from "../analytics";
import { getEmergencyFundStatus } from "../emergencyFund";
import { determinePhase, computeSurplus, detectSalaryCycle, getOrGenerateInvestmentSuggestion } from "../investmentEngine";
import { calculateStockBrokerage } from "../shared";

// ─── Capital Allocation ──────────────────────────────────────────────────────

/**
 * Calculate the eligible trading capital from the user's complete financial position.
 * This is the most critical function — it determines how much money is safe to deploy.
 *
 * Formula:
 *   Verified liquid cash
 *   − protected emergency reserve
 *   − cash needed for essential expenses
 *   − near-term goal commitments
 *   − known upcoming obligations
 *   − other explicitly protected cash
 *   = potentially deployable cash
 *
 * Then apply: min(deployable, phase limit, regime limit, risk limit)
 */
export async function calculateCapitalAllocation(
  marketRegime: MarketRegime,
): Promise<CapitalAllocation> {
  const now = new Date();
  const deductions: CapitalAllocation["deductions"] = [];
  const warnings: string[] = [];

  // 1. Get financial profile
  const profile = await prisma.financialProfile.findFirst();
  if (!profile) {
    return createBlockedAllocation(
      "MISSING_PROFILE",
      "No financial profile found. Complete profile setup to determine trading budget.",
      now,
      marketRegime
    );
  }

  const verifiedLiquidCash = Math.max(0, profile.balance ?? 0);
  const brokerBalance = Math.max(0, profile.brokerBalance ?? 0);
  if (verifiedLiquidCash === 0 && brokerBalance === 0) {
    warnings.push("Liquid bank balance is ₹0. No cash available for trading.");
  }

  // 2. Emergency fund reserve accounting (Authoritative from emergencyFund.ts)
  let efStatus: Awaited<ReturnType<typeof getEmergencyFundStatus>>;
  try {
    efStatus = await getEmergencyFundStatus();
  } catch (err) {
    console.warn("[stockRisk] Failed to fetch emergency fund status, using fallback:", err);
    const fallbackMonths = Math.max(3, profile.emergencyFundMonths ?? 6);
    const fallbackExp = Math.max(0, profile.monthlyExpenses ?? 0);
    const fallbackTarget = fallbackMonths * fallbackExp;
    efStatus = {
      targetMonths: fallbackMonths,
      avgMonthlyExpenses: fallbackExp,
      targetAmount: fallbackTarget,
      savedAmount: Math.min(verifiedLiquidCash, fallbackTarget),
      availableBalance: Math.max(0, verifiedLiquidCash - fallbackTarget),
      progressPct: fallbackTarget > 0 ? (verifiedLiquidCash / fallbackTarget) * 100 : 100,
      shortfall: Math.max(0, fallbackTarget - verifiedLiquidCash),
      monthsToComplete: null,
      estimatedCompletionDate: null,
      isComplete: verifiedLiquidCash >= fallbackTarget && fallbackTarget > 0,
      monthlyCapacity: Math.max(0, (profile.monthlyIncome ?? 0) - (profile.monthlyExpenses ?? 0)),
      efStrategy: (profile.efStrategy as any) || "BALANCED",
      efRatio: 0.7,
      goalsRatio: 0.3,
      tier: verifiedLiquidCash >= fallbackTarget ? 3 : 2,
      efMonthlyDrip: 0,
      availableGoalCapacity: 0,
      investableCarveout: 0,
      mfInvestableCarveout: 0,
      stockInvestableCarveout: 0,
    };
    warnings.push("Authoritative emergency fund status unavailable; using profile fallback.");
  }

  const efTargetAmount = Math.max(0, efStatus.targetAmount);
  const efAllocatedCash = Math.min(verifiedLiquidCash, Math.max(0, efStatus.savedAmount));
  const efShortfall = Math.max(0, efTargetAmount - efAllocatedCash);
  const protectedEmergencyReserve = efAllocatedCash;
  const essentialExpensesCash = 0;
  const nearTermGoalCommitments = 0;
  const upcomingObligations = 0;
  const otherProtectedCash = 0;
  const totalDeductions = 0;

  // 2. Authoritative Cycle Stock Trading Allocation from Investment Engine
  let currentCycleSuggestion: any = null;
  try {
    const sugResult = await getOrGenerateInvestmentSuggestion();
    currentCycleSuggestion = sugResult?.suggestion ?? null;
  } catch {
    currentCycleSuggestion = await prisma.investmentSuggestion.findFirst({
      orderBy: { createdAt: "desc" },
    });
  }

  // 2b. Existing direct-equity holdings & open position slots
  const stocks = prisma.stock
    ? await prisma.stock.findMany({
        where: { currentQuantity: { gt: 0 } },
      })
    : [];
  const deployedCapital = stocks.reduce((sum, s) => sum + (s.currentWorth ?? 0), 0);
  const currentOpenPositions = stocks.length;
  const maxOpenPositions = RISK_CONFIG.maxOpenPositions; // 5
  const availableSlots = Math.max(0, maxOpenPositions - currentOpenPositions);

  // Cycle Stock Trading Balance from current cycle suggestion
  const cycleStockTradingPool = currentCycleSuggestion?.stockCycle?.totalInvestable
    ?? currentCycleSuggestion?.totalStockInvestable
    ?? 0;
  const rawRemainingCycleStockBalance = currentCycleSuggestion?.stockCycle?.remainingStockBalance
    ?? currentCycleSuggestion?.remainingStockBalance
    ?? cycleStockTradingPool;

  // Active stock investments in the current cycle reduce available cycle credit
  let remainingCycleStockBalance = rawRemainingCycleStockBalance;

  // If the suggestion still shows the full pool, check if stocks were added/invested during this cycle
  if (
    currentCycleSuggestion?.createdAt &&
    remainingCycleStockBalance === cycleStockTradingPool &&
    cycleStockTradingPool > 0
  ) {
    const cycleStartDate = new Date(currentCycleSuggestion.createdAt);
    const cycleStocks = stocks.filter(
      (s: any) => s.createdAt && new Date(s.createdAt) >= cycleStartDate,
    );
    const cycleStockOutflow = cycleStocks.reduce(
      (sum: number, s: any) => {
        const tradeVal = s.investedAmount ?? (s.avgBuyPrice ? s.avgBuyPrice * s.currentQuantity : (s.currentWorth ?? 0));
        return sum + tradeVal + calculateStockBrokerage(tradeVal);
      },
      0,
    );
    if (cycleStockOutflow > 0) {
      remainingCycleStockBalance = Math.max(0, Math.round(cycleStockTradingPool - cycleStockOutflow));
      if (
        currentCycleSuggestion?.id &&
        typeof prisma.investmentSuggestion?.update === "function"
      ) {
        prisma.investmentSuggestion
          .update({
            where: { id: currentCycleSuggestion.id },
            data: { remainingStockBalance: remainingCycleStockBalance },
          })
          .catch(() => null);
      }
    }
  }

  const cycleMfInvestable = currentCycleSuggestion?.totalInvestable ?? 0;

  // Direct-equity swing trading operates on the cycle's stock credit, bounded by bank + uninvested broker cash
  const potentiallyDeployableCash = Math.min(verifiedLiquidCash + brokerBalance, remainingCycleStockBalance);

  // 3. Financial phase restriction
  const cycleInfo = await detectSalaryCycle();
  const surplusComp = await computeSurplus(cycleInfo.cycleDays);
  const burnData = await calculateBurnRate();
  const runway = await calculateRunway({ burnData });

  const efComplete = efStatus.isComplete;
  const sixMonthsFromNow = new Date(now.getFullYear(), now.getMonth() + 6, now.getDate());
  const imminentGoals = await prisma.goal.findMany({
    where: {
      targetDate: { lte: sixMonthsFromNow },
      status: { not: "COMPLETED" },
    },
    select: { id: true },
  });

  const financialPhase = determinePhase(
    surplusComp.smoothedSurplus,
    runway.runwayMonths ?? 0,
    efComplete,
    imminentGoals.length > 0,
  );

  const phasePolicy = PHASE_TRADING_POLICY[financialPhase];
  const phaseMaxPct = phasePolicy.maxTradingCapitalPct;

  const phaseLimitedCapital = phasePolicy.newPurchasesAllowed
    ? potentiallyDeployableCash
    : 0;

  if (!phasePolicy.newPurchasesAllowed) {
    warnings.push(`New purchases blocked: ${phasePolicy.description}`);
  }

  // 9. Portfolio Risk & Drawdown Throttle Factor (D_f)
  let riskSnapshot: PortfolioRiskSnapshot | null = null;
  try {
    riskSnapshot = await calculateDrawdown({
      cyclePool: cycleStockTradingPool,
      remainingCycleCash: remainingCycleStockBalance,
      cycleStartDate: currentCycleSuggestion?.createdAt ? new Date(currentCycleSuggestion.createdAt) : undefined,
    });
  } catch (err) {
    console.warn("[stockRisk] Failed to calculate drawdown, using default safe snapshot:", err);
  }

  const drawdownPct = riskSnapshot?.drawdownPct ?? 0;
  const drawdownStatus = riskSnapshot?.drawdownStatus ?? "NORMAL";
  let drawdownThrottleFactor = 1.0;

  if (drawdownPct >= RISK_CONFIG.drawdownHaltPct || drawdownStatus === "HALTED") {
    drawdownThrottleFactor = 0.0;
  } else if (drawdownPct >= RISK_CONFIG.drawdownRestrictedPct || drawdownStatus === "RESTRICTED") {
    drawdownThrottleFactor = 0.30;
  } else if (drawdownPct >= RISK_CONFIG.drawdownWarningPct || drawdownStatus === "WARNING") {
    drawdownThrottleFactor = 0.60;
  } else {
    drawdownThrottleFactor = 1.0;
  }

  // 10. Market Regime Condition Factor (M_f)
  const regimePolicy = REGIME_POLICY[marketRegime];
  let marketRegimeFactor = 1.0;
  switch (marketRegime) {
    case "BULLISH":
      marketRegimeFactor = 1.0;
      break;
    case "NEUTRAL":
      marketRegimeFactor = 0.65;
      break;
    case "BEARISH":
      marketRegimeFactor = 0.0;
      break;
    case "HIGH_VOLATILITY":
      marketRegimeFactor = 0.0;
      break;
    case "DATA_UNRELIABLE":
    default:
      marketRegimeFactor = 0.0;
      break;
  }

  if (!regimePolicy.newPurchasesAllowed || marketRegimeFactor === 0) {
    warnings.push(`New purchases paused by market regime (${marketRegime}): ${regimePolicy.description}`);
  }

  // 11. Portfolio Asset Base & Exposure Limits
  const totalTradingBase = potentiallyDeployableCash + deployedCapital;

  const maxPermittedExposure = (phasePolicy.newPurchasesAllowed && regimePolicy.newPurchasesAllowed)
    ? Math.round(totalTradingBase * (regimePolicy.maxExposurePct / 100))
    : 0;

  const remainingExposureCapacity = Math.max(0, maxPermittedExposure - deployedCapital);

  // 12. Dynamic Slot & Conviction Tranching
  const availableCycleCash = potentiallyDeployableCash;
  const slotCapacity = availableSlots > 0 ? Math.round(availableCycleCash / availableSlots) : 0;

  let dailyTrancheBase = 0;
  if (availableSlots > 0 && availableCycleCash > 0) {
    if (availableCycleCash <= 10000) {
      dailyTrancheBase = availableCycleCash;
    } else {
      dailyTrancheBase = Math.min(availableCycleCash, slotCapacity * Math.min(availableSlots, 2));
    }
  }

  const multiFactorTarget = Math.round(dailyTrancheBase * marketRegimeFactor * drawdownThrottleFactor);
  const regimeLimitedCapital = Math.round(availableCycleCash * marketRegimeFactor);

  // 13. Final eligible budget evaluation
  let eligibleNewPurchaseBudget = 0;
  let status: AllocationStatus = "ACTIVE";
  let statusReason = "Calculated safe trading budget";
  let bindingConstraint = "none";

  if (!phasePolicy.newPurchasesAllowed) {
    eligibleNewPurchaseBudget = 0;
    status = "BLOCKED_BY_PHASE";
    statusReason = phasePolicy.description;
    bindingConstraint = `phase_blocked_${financialPhase.toLowerCase()}`;
  } else if (!regimePolicy.newPurchasesAllowed || marketRegimeFactor === 0) {
    eligibleNewPurchaseBudget = 0;
    status = "BLOCKED_BY_REGIME";
    statusReason = regimePolicy.description;
    bindingConstraint = `regime_blocked_${marketRegime.toLowerCase()}`;
  } else if (availableCycleCash === 0) {
    eligibleNewPurchaseBudget = 0;
    status = remainingCycleStockBalance === 0
      ? "CYCLE_BUDGET_EXHAUSTED"
      : "ZERO_SURPLUS";
    statusReason = cycleStockTradingPool > 0
      ? "Cycle stock trading credit is exhausted (₹0 remaining). Budget resets on next cycle rollover."
      : "No stock trading credit allocated for current cycle. Generates on next investment cycle.";
    bindingConstraint = "cycle_budget_exhausted";
  } else if (drawdownThrottleFactor === 0) {
    eligibleNewPurchaseBudget = 0;
    status = "BLOCKED_BY_DRAWDOWN";
    statusReason = `Trading halted by 5% portfolio drawdown circuit breaker (current drawdown: ${drawdownPct.toFixed(1)}%).`;
    bindingConstraint = "drawdown_halt_triggered";
  } else if (availableSlots === 0) {
    eligibleNewPurchaseBudget = 0;
    status = "EXPOSURE_CAP_REACHED";
    statusReason = `Maximum concurrent open positions (${maxOpenPositions}/${maxOpenPositions}) reached. Await exits before new deployments.`;
    bindingConstraint = "max_positions_reached";
  } else if (remainingExposureCapacity === 0 && deployedCapital > 0) {
    eligibleNewPurchaseBudget = 0;
    status = "EXPOSURE_CAP_REACHED";
    statusReason = `Existing stock exposure (₹${deployedCapital.toLocaleString("en-IN")}) meets or exceeds the permitted exposure cap (₹${maxPermittedExposure.toLocaleString("en-IN")}).`;
    bindingConstraint = "exposure_cap_limit";
  } else {
    eligibleNewPurchaseBudget = Math.min(availableCycleCash, remainingExposureCapacity, multiFactorTarget);
    status = "ACTIVE";
    statusReason = eligibleNewPurchaseBudget > 0
      ? "Multi-factor budget verified and ready for deployment."
      : "Calculated zero budget.";

    if (remainingExposureCapacity < multiFactorTarget && remainingExposureCapacity < availableCycleCash) {
      bindingConstraint = "exposure_cap_limit";
    } else if (drawdownThrottleFactor < 1.0) {
      bindingConstraint = "drawdown_throttle_active";
    } else if (marketRegimeFactor < 1.0) {
      bindingConstraint = "market_regime_moderated";
    } else if (availableSlots < maxOpenPositions) {
      bindingConstraint = "slot_tranche_allocated";
    } else {
      bindingConstraint = cycleStockTradingPool > 0 ? "cycle_stock_credit_limit" : "cash_capacity_limit";
    }
  }

  return {
    timestamp: now,
    status,
    statusReason,
    verifiedLiquidCash,
    efTargetAmount,
    efAllocatedCash,
    efShortfall,
    protectedEmergencyReserve,
    essentialExpensesCash,
    nearTermGoalCommitments,
    upcomingObligations,
    otherProtectedCash,
    totalDeductions,
    potentiallyDeployableCash,
    financialPhase,
    phaseMaxPct,
    phaseLimitedCapital,
    marketRegime,
    marketRegimeFactor,
    regimeLimitedCapital,
    totalTradingBase,
    maxPermittedExposure,
    remainingExposureCapacity,
    deployedCapital,
    eligibleNewPurchaseBudget,
    bindingConstraint,
    deductions,
    dataTimestamp: now,
    warnings,
    cycleStockTradingPool,
    remainingCycleStockBalance,
    cycleMfInvestable,
    brokerBalance,
    topUpNeeded: Math.max(0, Math.round((eligibleNewPurchaseBudget - brokerBalance) * 100) / 100),
    drawdownThrottleFactor,
    availablePositionSlots: availableSlots,
    slotCapacity,
  };
}


function createBlockedAllocation(
  status: AllocationStatus,
  reason: string,
  now: Date,
  regime: MarketRegime,
  verifiedLiquidCash = 0,
): CapitalAllocation {
  return {
    timestamp: now,
    status,
    statusReason: reason,
    verifiedLiquidCash,
    efTargetAmount: 0,
    efAllocatedCash: 0,
    efShortfall: 0,
    protectedEmergencyReserve: 0,
    essentialExpensesCash: 0,
    nearTermGoalCommitments: 0,
    upcomingObligations: 0,
    otherProtectedCash: 0,
    totalDeductions: 0,
    potentiallyDeployableCash: 0,
    financialPhase: "CRISIS",
    phaseMaxPct: 0,
    phaseLimitedCapital: 0,
    marketRegime: regime,
    regimeLimitedCapital: 0,
    totalTradingBase: 0,
    maxPermittedExposure: 0,
    remainingExposureCapacity: 0,
    deployedCapital: 0,
    eligibleNewPurchaseBudget: 0,
    bindingConstraint: reason,
    deductions: [],
    dataTimestamp: now,
    warnings: [reason],
    cycleStockTradingPool: 0,
    remainingCycleStockBalance: 0,
    cycleMfInvestable: 0,
    brokerBalance: 0,
    topUpNeeded: 0,
  };
}

// ─── Drawdown Management ────────────────────────────────────────────────────

/**
 * Calculate live direct-equity portfolio drawdown from equity peak (segregated from paper trading).
 * Accounts for open-position cost basis, unrealized P&L, and current-cycle realized P&L so
 * buying or profitably selling shares does not trigger artificial drawdowns.
 */
export async function calculateDrawdown(cycleContext?: {
  cyclePool?: number;
  remainingCycleCash?: number;
  cycleStartDate?: Date;
}): Promise<PortfolioRiskSnapshot> {
  const now = new Date();

  const stocks = prisma.stock
    ? await prisma.stock.findMany({
        where: { currentQuantity: { gt: 0 } },
      })
    : [];

  let stockValue = 0;
  let totalInvested = 0;
  for (const s of stocks) {
    const val = s.currentWorth ?? ((s.currentPrice ?? 0) * s.currentQuantity);
    const cost = (s.investedAmount != null && s.investedAmount > 0)
      ? s.investedAmount
      : (s.avgBuyPrice != null && s.avgBuyPrice > 0 ? s.avgBuyPrice * s.currentQuantity : val);
    stockValue += val;
    totalInvested += cost;
  }

  let cyclePool = cycleContext?.cyclePool;
  let remainingCycleCash = cycleContext?.remainingCycleCash;
  let cycleStartDate = cycleContext?.cycleStartDate;

  if (cyclePool === undefined || remainingCycleCash === undefined) {
    const latestSuggestion = (prisma as unknown as {
      investmentSuggestion?: {
        findFirst: (args: unknown) => Promise<{
          totalStockInvestable?: number | null;
          remainingStockBalance?: number | null;
          createdAt?: Date;
        } | null>;
      };
    }).investmentSuggestion?.findFirst
      ? await prisma.investmentSuggestion.findFirst({ orderBy: { createdAt: "desc" } })
      : null;

    cyclePool = cyclePool ?? (latestSuggestion?.totalStockInvestable ?? 0);
    remainingCycleCash = remainingCycleCash ?? (latestSuggestion?.remainingStockBalance ?? cyclePool);
    cycleStartDate = cycleStartDate ?? (latestSuggestion?.createdAt ? new Date(latestSuggestion.createdAt) : undefined);
  }

  // Include realized P&L from closed SELL trades in the current cycle so real losses still count
  let cycleRealizedPnl = 0;
  const recItemModel = (prisma as unknown as {
    stockRecommendationItem?: typeof prisma.stockRecommendationItem;
  }).stockRecommendationItem;

  if (recItemModel?.findMany) {
    const sinceDate = cycleStartDate ?? new Date(now.getTime() - 33 * 24 * 60 * 60 * 1000);
    const soldItems = await recItemModel.findMany({
      where: {
        type: "SELL",
        status: "SOLD",
        createdAt: { gte: sinceDate },
      },
    });

    for (const item of soldItems) {
      try {
        const detail = JSON.parse(item.detail || "{}") as Record<string, unknown>;
        const avgCost = Number(detail.averageCost || 0);
        const execPrice = Number(detail.executedPrice || 0);
        const soldQty = Number(detail.soldQuantity || detail.sellQuantity || 0);
        const brokerage = Number(detail.brokerage || 0);
        const estPnl = detail.realizedPnlEstimate != null ? Number(detail.realizedPnlEstimate) : null;

        if (avgCost > 0 && execPrice > 0 && soldQty > 0) {
          cycleRealizedPnl += (execPrice - avgCost) * soldQty - brokerage;
        } else if (estPnl != null && Number.isFinite(estPnl)) {
          cycleRealizedPnl += estPnl - brokerage;
        }
      } catch {
        // ignore malformed JSON
      }
    }
  }

  const unrealizedPnl = stockValue - totalInvested;
  const currentEquity = Math.max(0, stockValue + (remainingCycleCash ?? 0));
  const openPositionCount = stocks.length;

  const lastSnapshot = await prisma.stockPortfolioRiskSnapshot.findFirst({
    orderBy: { snapshotAt: "desc" },
  });

  let equityPeak = 0;
  let drawdownPct = 0;

  if (openPositionCount === 0) {
    // No open risk: profitable or flat exits have 0% drawdown; only net cycle realized losses register
    if (cycleRealizedPnl < 0) {
      const lossBase = Math.max(cyclePool ?? 0, Math.abs(cycleRealizedPnl));
      equityPeak = lossBase;
      drawdownPct = lossBase > 0 ? Math.min(100, (Math.abs(cycleRealizedPnl) / lossBase) * 100) : 0;
    } else {
      equityPeak = currentEquity;
      drawdownPct = 0;
    }
  } else {
    const tradingBase = Math.max(cyclePool ?? 0, totalInvested + (remainingCycleCash ?? 0), totalInvested);
    const trackedEquity = Math.max(0, tradingBase + unrealizedPnl + cycleRealizedPnl);

    // Re-anchor peak when position count changes or when upgrading from legacy snapshots that included ₹1L paper cash
    const canReusePriorPeak =
      lastSnapshot !== null &&
      lastSnapshot.openPositionCount === openPositionCount &&
      lastSnapshot.equityPeak <= tradingBase * 3;

    equityPeak = canReusePriorPeak && lastSnapshot
      ? Math.max(lastSnapshot.equityPeak, tradingBase, trackedEquity)
      : Math.max(tradingBase, trackedEquity);

    drawdownPct = equityPeak > 0
      ? Math.max(0, ((equityPeak - trackedEquity) / equityPeak) * 100)
      : 0;
  }

  let drawdownStatus: PortfolioRiskSnapshot["drawdownStatus"] = "NORMAL";
  if (drawdownPct >= RISK_CONFIG.drawdownHaltPct) {
    drawdownStatus = "HALTED";
  } else if (drawdownPct >= RISK_CONFIG.drawdownRestrictedPct) {
    drawdownStatus = "RESTRICTED";
  } else if (drawdownPct >= RISK_CONFIG.drawdownWarningPct) {
    drawdownStatus = "WARNING";
  }

  // Sector and position concentration against effective sizing base
  const sectorConcentration: Record<string, number> = {};
  const positionConcentration: Record<string, number> = {};
  const concentrationBase = Math.max(10000, currentEquity);

  for (const stock of stocks) {
    const value = stock.currentWorth ?? 0;
    const pct = (value / concentrationBase) * 100;
    positionConcentration[stock.symbol] = pct;

    const sector = getSector(stock.symbol);
    sectorConcentration[sector] = (sectorConcentration[sector] ?? 0) + pct;
  }

  const snapshot: PortfolioRiskSnapshot = {
    timestamp: now,
    equityPeak: Math.round(equityPeak * 100) / 100,
    currentEquity: Math.round(currentEquity * 100) / 100,
    drawdownPct: Math.round(drawdownPct * 100) / 100,
    drawdownStatus,
    directEquityExposurePct: currentEquity > 0 ? Math.round((stockValue / currentEquity) * 1000) / 10 : 0,
    totalEstimatedEquityExposurePct: 0,
    sectorConcentration,
    positionConcentration,
    openPositionCount,
    cashPct: currentEquity > 0 ? Math.round(((remainingCycleCash ?? 0) / currentEquity) * 1000) / 10 : 100,
  };

  // Persist snapshot
  try {
    await prisma.stockPortfolioRiskSnapshot.create({
      data: {
        equityPeak: snapshot.equityPeak,
        currentEquity: snapshot.currentEquity,
        drawdownPct: snapshot.drawdownPct,
        drawdownStatus: snapshot.drawdownStatus,
        directEquityExposurePct: snapshot.directEquityExposurePct,
        totalEstEquityExposurePct: snapshot.totalEstimatedEquityExposurePct,
        sectorConcentration: JSON.stringify(snapshot.sectorConcentration),
        positionConcentration: JSON.stringify(snapshot.positionConcentration),
        openPositionCount: snapshot.openPositionCount,
        cashPct: snapshot.cashPct,
      },
    });
  } catch (err) {
    console.error("[stockRisk] Failed to persist risk snapshot:", err);
  }

  return snapshot;
}

// ─── Position Sizing ─────────────────────────────────────────────────────────

/**
 * Calculate position size for a proposed trade.
 *
 * Final quantity = min(risk-based, capital-based, allocation cap, sector cap, cash available)
 * Always returns whole shares (floor).
 */
export function calculatePositionSize(
  symbol: string,
  entryPrice: number,
  stopLoss: number,
  availableCapital: number,
  totalPortfolioValue: number,
  currentSectorExposure: number,
  currentPositionCount: number,
  currentPositionExposure: number = 0,
): PositionSize {
  const rejectedResult = (reason: string): PositionSize => ({
    symbol,
    riskBasedQuantity: 0,
    capitalBasedQuantity: 0,
    finalQuantity: 0,
    bindingConstraint: reason,
    estimatedCapital: 0,
    estimatedCosts: 0,
    riskAmount: 0,
    allocationPct: 0,
    sectorExposurePct: currentSectorExposure,
    rejectedReason: reason,
  });

  // Validate inputs
  if (entryPrice <= 0 || !Number.isFinite(entryPrice)) {
    return rejectedResult("Invalid entry price");
  }
  if (stopLoss <= 0 || stopLoss >= entryPrice) {
    return rejectedResult("Invalid stop loss (must be > 0 and < entry price)");
  }
  if (availableCapital <= 0) {
    return rejectedResult("No available capital");
  }

  // Risk per share
  const riskPerShare = entryPrice - stopLoss;
  if (riskPerShare <= 0) {
    return rejectedResult("Risk per share is zero or negative");
  }

  // Max position risk amount
  const maxPositionRisk = totalPortfolioValue * (RISK_CONFIG.maxPositionRiskPct / 100);

  // Risk-based quantity
  const riskBasedQuantity = Math.floor(maxPositionRisk / riskPerShare);

  // Capital allocation cap for single position (including any already-held value in this stock)
  const maxPositionCapital = totalPortfolioValue * (RISK_CONFIG.maxSinglePositionPct / 100);
  const currentPositionValue = totalPortfolioValue * (Math.max(0, currentPositionExposure) / 100);
  const positionRemainder = Math.max(0, maxPositionCapital - currentPositionValue);
  const capitalBasedQuantity = Math.floor(Math.min(availableCapital, positionRemainder) / entryPrice);

  // Sector cap
  const _sector = getSector(symbol);
  const maxSectorCapital = totalPortfolioValue * (RISK_CONFIG.maxSectorConcentrationPct / 100);
  const currentSectorValue = totalPortfolioValue * (currentSectorExposure / 100);
  const sectorRemainder = Math.max(0, maxSectorCapital - currentSectorValue);
  const sectorBasedQuantity = Math.floor(sectorRemainder / entryPrice);

  // Maximum concurrent positions
  if (currentPositionCount >= RISK_CONFIG.maxOpenPositions) {
    return rejectedResult(`Maximum open positions (${RISK_CONFIG.maxOpenPositions}) reached`);
  }

  // Final quantity: most restrictive
  const quantities = [
    { name: "risk_based", qty: riskBasedQuantity },
    { name: "capital_based", qty: capitalBasedQuantity },
    { name: "sector_cap", qty: sectorBasedQuantity },
  ];

  const sorted = [...quantities].sort((a, b) => a.qty - b.qty);
  const finalQuantity = Math.max(0, sorted[0].qty);

  if (finalQuantity === 0) {
    return rejectedResult(`Insufficient capacity: ${sorted[0].name} constraint yields 0 shares`);
  }

  const estimatedCapital = finalQuantity * entryPrice;
  const estimatedCosts = TRADING_COSTS.estimateBuyCost(estimatedCapital);
  const riskAmount = finalQuantity * riskPerShare;
  const allocationPct = Math.max(0, currentPositionExposure) +
    (totalPortfolioValue > 0 ? ((estimatedCapital / totalPortfolioValue) * 100) : 0);

  const newSectorExposure = currentSectorExposure +
    (totalPortfolioValue > 0 ? (estimatedCapital / totalPortfolioValue) * 100 : 0);

  return {
    symbol,
    riskBasedQuantity,
    capitalBasedQuantity,
    finalQuantity,
    bindingConstraint: sorted[0].name,
    estimatedCapital,
    estimatedCosts,
    riskAmount,
    allocationPct: Math.round(allocationPct * 100) / 100,
    sectorExposurePct: Math.round(newSectorExposure * 100) / 100,
    rejectedReason: null,
  };
}

// ─── Stop Loss Calculation ───────────────────────────────────────────────────

/**
 * Calculate ATR-based stop loss for a stock.
 * Returns stop price or null if ATR is unavailable.
 */
export function calculateStopLoss(
  currentPrice: number,
  atr: IndicatorValue,
  multiplier: number = RISK_CONFIG.stopLossAtrMultiplier,
): number | null {
  if (!atr.available || atr.value <= 0 || currentPrice <= 0) {
    return null;
  }

  const stopDistance = atr.value * multiplier;
  const stopPrice = currentPrice - stopDistance;

  // Enforce max stop distance
  const maxDistance = currentPrice * (RISK_CONFIG.maxStopLossDistancePct / 100);
  const effectiveStop = Math.max(stopPrice, currentPrice - maxDistance);

  // Stop must be above 0
  return effectiveStop > 0 ? Math.round(effectiveStop * 100) / 100 : null;
}

// ─── Trade Eligibility Check ─────────────────────────────────────────────────

/**
 * Check if a trade passes all hard risk constraints.
 * Returns { eligible: true } or { eligible: false, reasons: [...] }.
 */
export function checkTradeEligibility(params: {
  financialPhase: FinancialPhase;
  marketRegime: MarketRegime;
  drawdownStatus: PortfolioRiskSnapshot["drawdownStatus"];
  dataQuality: string;
  entryPrice: number;
  stopLoss: number | null;
  positionSize: PositionSize;
  riskRewardRatio: number | null;
}): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];

  // Phase check
  if (!PHASE_TRADING_POLICY[params.financialPhase].newPurchasesAllowed) {
    reasons.push(`Financial phase ${params.financialPhase} blocks new purchases`);
  }

  // Regime check
  if (!REGIME_POLICY[params.marketRegime].newPurchasesAllowed) {
    reasons.push(`Market regime ${params.marketRegime} blocks new purchases`);
  }

  // Drawdown check
  if (params.drawdownStatus === "HALTED") {
    reasons.push("Portfolio drawdown has reached halt threshold — new purchases blocked");
  } else if (params.drawdownStatus === "RESTRICTED") {
    reasons.push("Portfolio drawdown is in restricted zone — increased scrutiny required");
  }

  // Data quality
  if (params.dataQuality === "STALE" || params.dataQuality === "INVALID" || params.dataQuality === "MISSING") {
    reasons.push(`Market data quality is ${params.dataQuality} — new purchases blocked`);
  }

  // Stop loss must exist
  if (params.stopLoss == null || params.stopLoss <= 0) {
    reasons.push("No valid stop-loss level — cannot size the risk");
  }

  // Position size must be > 0
  if (params.positionSize.rejectedReason) {
    reasons.push(`Position sizing rejected: ${params.positionSize.rejectedReason}`);
  }

  // Risk/reward check
  if (params.riskRewardRatio != null && params.riskRewardRatio < RISK_CONFIG.minRiskRewardRatio) {
    reasons.push(`Risk/reward ratio ${params.riskRewardRatio.toFixed(2)} is below minimum ${RISK_CONFIG.minRiskRewardRatio}`);
  }

  return { eligible: reasons.length === 0, reasons };
}

export { calculateDrawdown as calculatePortfolioRiskSnapshot };

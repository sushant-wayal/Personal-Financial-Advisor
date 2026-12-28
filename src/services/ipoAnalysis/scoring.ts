/**
 * ipoAnalysis/scoring.ts — Empirical, Minimal-Risk 100-Point Indian IPO Scoring Engine (Zero GMP).
 *
 * Weights grounded in SEBI primary-market studies & Indian IPO empirical research:
 * 1. Institutional & Smart-Money Demand (45 pts): QIB (25) + MF/DFI mix (5) + bNII (10) + Breadth (5)
 * 2. Issue Structure, Anchor & Governance (25 pts): Fresh/OFS (8) + Anchor (6) + Board (6) + Size (5)
 * 3. Valuation & Financial Health (30 pts): P/E vs Peer (12) + RoNW/PAT (8) + Rev CAGR (5) + D/E (5)
 *
 * Missing fields are excluded from the denominator (confidence-normalized) rather than
 * scored as zero, and missing valuation caps verdict at APPLY (never STRONG_APPLY).
 */

import type {
  IpoActionTiming,
  IpoDataConfidence,
  IpoDetails,
  IpoScoreBreakdown,
  IpoStrategy,
  IpoVerdict,
} from "../ipoData/types";

export interface IpoScoringContext {
  marketRegime?: string;
  referenceDate?: string; // YYYY-MM-DD in IST
}

export interface RegimeHurdles {
  strongApply: number;
  apply: number;
  neutral: number;
  isDefensive: boolean;
}

export interface BiddingTimingInfo {
  actionTiming: IpoActionTiming;
  isEarlyDay1: boolean;
  isFinalOrClosed: boolean;
}

function toIsoDateStr(value: string | Date): string {
  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

export function getRegimeHurdles(marketRegime?: string): RegimeHurdles {
  const regime = (marketRegime || "").toLowerCase();
  const isDefensive =
    regime.includes("bear") ||
    regime.includes("risk_off") ||
    regime.includes("defensive") ||
    regime.includes("volatil") ||
    regime.includes("crash");

  return isDefensive
    ? { strongApply: 88, apply: 73, neutral: 58, isDefensive: true }
    : { strongApply: 80, apply: 65, neutral: 50, isDefensive: false };
}

export function getIpoBiddingTiming(
  ipo: Pick<IpoDetails, "openDate" | "closeDate">,
  referenceDate?: string,
): BiddingTimingInfo {
  const openStr = toIsoDateStr(ipo.openDate);
  const closeStr = toIsoDateStr(ipo.closeDate);
  const refStr = referenceDate ? referenceDate.slice(0, 10) : closeStr;

  if (refStr < openStr) {
    return { actionTiming: "UPCOMING", isEarlyDay1: true, isFinalOrClosed: false };
  }
  if (refStr >= closeStr) {
    return { actionTiming: "ACTIONABLE", isEarlyDay1: false, isFinalOrClosed: true };
  }
  return {
    actionTiming: "WAIT_FOR_DAY_3",
    isEarlyDay1: refStr === openStr,
    isFinalOrClosed: false,
  };
}

/**
 * 1. Institutional & Smart-Money Demand Sub-Score (Max 45 points)
 */
export function calculateDemandScore(
  ipo: Pick<
    IpoDetails,
    "qibSub" | "niiSub" | "bNiiSub" | "sNiiSub" | "qibMfSharePct" | "qibDfiSharePct" | "totalSub" | "retailSub"
  >,
  timing?: Pick<BiddingTimingInfo, "isEarlyDay1" | "isFinalOrClosed">,
): { score: number; maxObserved: number; frothPenalty: number; specNiiPenalty: boolean } {
  let raw = 0;
  let maxObserved = 0;

  // QIB Demand (Max 25 pts — strongest official Indian IPO predictor)
  maxObserved += 25;
  if (ipo.qibSub >= 50) raw += 25;
  else if (ipo.qibSub >= 20) raw += 21;
  else if (ipo.qibSub >= 10) raw += 17;
  else if (ipo.qibSub >= 5) raw += 13;
  else if (ipo.qibSub >= 2) raw += 8;
  else if (ipo.qibSub >= 1) raw += 4;

  // Institutional Quality: Domestic MF + DFI share of QIB (Max 5 pts)
  const hasInstMix = ipo.qibMfSharePct != null || ipo.qibDfiSharePct != null;
  if (hasInstMix || ipo.qibSub === 0) {
    maxObserved += 5;
    const mf = ipo.qibMfSharePct ?? 0;
    const dfi = ipo.qibDfiSharePct ?? 0;
    if (mf > 0 && mf + dfi >= 25) raw += 5;
    else if (mf > 0) raw += 3;
    else if (ipo.qibSub > 0) raw += 1;
  }

  // NII Conviction: prioritize bNII (> Rs 10L) over aggregate NII (Max 10 pts)
  let specNiiPenalty = false;
  if (ipo.bNiiSub != null) {
    maxObserved += 10;
    let niiPts = 0;
    if (ipo.bNiiSub >= 20) niiPts = 10;
    else if (ipo.bNiiSub >= 10) niiPts = 8;
    else if (ipo.bNiiSub >= 5) niiPts = 6;
    else if (ipo.bNiiSub >= 2) niiPts = 4;
    else if (ipo.bNiiSub >= 1) niiPts = 2;

    if ((ipo.sNiiSub ?? 0) >= 2 * ipo.bNiiSub && (ipo.sNiiSub ?? 0) >= 5) {
      niiPts = Math.max(0, niiPts - 2);
      specNiiPenalty = true;
    }
    raw += niiPts;
  } else {
    // Fallback to aggregate NII capped at 8 pts when bNII split is unavailable.
    maxObserved += 8;
    if (ipo.niiSub >= 20) raw += 8;
    else if (ipo.niiSub >= 10) raw += 6;
    else if (ipo.niiSub >= 5) raw += 5;
    else if (ipo.niiSub >= 2) raw += 3;
    else if (ipo.niiSub >= 1) raw += 1;
  }

  // Overall & Retail Breadth (Max 5 pts)
  maxObserved += 5;
  if (ipo.totalSub >= 15 && ipo.retailSub >= 2) raw += 5;
  else if (ipo.totalSub >= 5 && ipo.retailSub >= 1) raw += 3;
  else if (ipo.totalSub >= 1.5) raw += 2;

  // Froth Divergence Penalty (Day 2/3 only — Day 1 QIB is routinely 0x).
  let frothPenalty = 0;
  const isEarlyDay1 = timing?.isEarlyDay1 ?? false;
  const isFinalOrClosed = timing?.isFinalOrClosed ?? true;
  if (!isEarlyDay1) {
    if (ipo.retailSub >= 5 && ipo.qibSub < 1) {
      frothPenalty = 12;
    } else if (isFinalOrClosed && ipo.totalSub >= 3 && ipo.qibSub < 1.5) {
      frothPenalty = 8;
    }
  }

  const score = Math.min(maxObserved, Math.max(0, raw - frothPenalty));
  return { score, maxObserved, frothPenalty, specNiiPenalty };
}

/**
 * 2. Issue Structure, Anchor & Governance Sub-Score (Max 25 points)
 */
export function calculateIssueQualityScore(
  ipo: Pick<IpoDetails, "freshIssueCr" | "ofsCr" | "issueSizeCr" | "hasAnchor" | "issueType">,
): { score: number; maxObserved: number; freshIssuePct: number | null } {
  let score = 0;
  let maxObserved = 0;

  // Fresh Issue vs OFS Ratio (Max 8 pts)
  const splitTotal = ipo.freshIssueCr + ipo.ofsCr;
  let freshIssuePct: number | null = null;
  if (splitTotal > 0) {
    maxObserved += 8;
    freshIssuePct = Math.round((ipo.freshIssueCr / splitTotal) * 1000) / 10;
    if (freshIssuePct >= 75) score += 8;
    else if (freshIssuePct >= 50) score += 6;
    else if (freshIssuePct >= 25) score += 4;
    else if (freshIssuePct > 0) score += 2;
  }

  // Anchor Book Confirmation (Max 6 pts)
  // shortcut: NSE anchor investor ZIP returns 503 to non-browser clients, so presence earns 6 pts until MF anchor parsing is added.
  if (ipo.hasAnchor != null) {
    maxObserved += 6;
    if (ipo.hasAnchor) score += 6;
  }

  // Board & Liquidity Tier (Max 6 pts — reflects elevated SME discount & liquidity risk)
  maxObserved += 6;
  if (ipo.issueType === "MAINBOARD") {
    score += 6;
  }

  // Issue Size Sweet Spot (Max 5 pts)
  if (ipo.issueSizeCr > 0) {
    maxObserved += 5;
    if (ipo.issueType === "MAINBOARD") {
      if (ipo.issueSizeCr >= 250 && ipo.issueSizeCr <= 5000) score += 5;
      else if (ipo.issueSizeCr > 5000 && ipo.issueSizeCr <= 15000) score += 3;
      else if (ipo.issueSizeCr < 250) score += 2;
      else score += 1;
    } else {
      if (ipo.issueSizeCr >= 50) score += 3;
      else if (ipo.issueSizeCr >= 25) score += 2;
    }
  }

  return { score: Math.min(maxObserved, Math.max(0, score)), maxObserved, freshIssuePct };
}

/**
 * 3. Valuation & Financial Health Sub-Score (Max 30 points)
 * Missing fields are excluded from maxObserved rather than treated as zero.
 */
export function calculateValuationScore(
  ipo: Pick<
    IpoDetails,
    "peRatio" | "industryPe" | "ronwPct" | "patMarginPct" | "revenueGrowthPct" | "debtToEquity" | "qibSub"
  >,
  timing?: Pick<BiddingTimingInfo, "isFinalOrClosed">,
): { score: number; maxObserved: number; stretchedPePenalty: boolean; hasValuationData: boolean } {
  let raw = 0;
  let maxObserved = 0;
  let stretchedPePenalty = false;

  // P/E vs Industry Peer P/E (Max 12 pts)
  if (ipo.peRatio != null && ipo.peRatio > 0 && ipo.industryPe != null && ipo.industryPe > 0) {
    maxObserved += 12;
    const ratio = ipo.peRatio / ipo.industryPe;
    if (ratio <= 0.8) raw += 12;
    else if (ratio <= 1.0) raw += 9;
    else if (ratio <= 1.15) raw += 6;
    else if (ratio <= 1.4) raw += 2;
    else if ((timing?.isFinalOrClosed ?? true) && ipo.qibSub < 5) {
      stretchedPePenalty = true;
    }
  } else if (ipo.peRatio != null && ipo.peRatio <= 0 && ipo.revenueGrowthPct != null) {
    // Confirmed loss-making company (negative EPS), distinct from missing P/E.
    maxObserved += 12;
    if (ipo.revenueGrowthPct >= 30) raw += 4;
  }

  // Profitability: RoNW & PAT Margin (Max 8 pts)
  if (ipo.ronwPct != null || ipo.patMarginPct != null) {
    maxObserved += 8;
    const ronw = ipo.ronwPct ?? 0;
    const pat = ipo.patMarginPct ?? 0;
    if (ronw >= 15 && pat >= 10) raw += 8;
    else if (ronw >= 10 && pat >= 6) raw += 5;
    else if (ronw >= 5) raw += 2;
  }

  // Revenue Growth 3Y CAGR (Max 5 pts)
  if (ipo.revenueGrowthPct != null) {
    maxObserved += 5;
    if (ipo.revenueGrowthPct >= 25) raw += 5;
    else if (ipo.revenueGrowthPct >= 15) raw += 3;
    else if (ipo.revenueGrowthPct >= 5) raw += 1;
  }

  // Balance Sheet Leverage: Debt-to-Equity (Max 5 pts)
  if (ipo.debtToEquity != null) {
    maxObserved += 5;
    if (ipo.debtToEquity < 0.3) raw += 5;
    else if (ipo.debtToEquity <= 0.8) raw += 3;
    else if (ipo.debtToEquity <= 1.2) raw += 1;
  }

  const score = Math.min(maxObserved, Math.max(0, raw - (stretchedPePenalty ? 5 : 0)));
  return { score, maxObserved, stretchedPePenalty, hasValuationData: maxObserved > 0 };
}

/**
 * Full Composite IPO Scoring calculation with confidence normalization & minimal-risk guardrails.
 */
export function computeCompositeIpoScore(
  ipo: IpoDetails,
  context?: IpoScoringContext,
): IpoScoreBreakdown {
  const timing = getIpoBiddingTiming(ipo, context?.referenceDate);
  const hurdles = getRegimeHurdles(context?.marketRegime);

  const demand = calculateDemandScore(ipo, timing);
  const issueQuality = calculateIssueQualityScore(ipo);
  const valuation = calculateValuationScore(ipo, timing);

  const rawObserved = demand.score + issueQuality.score + valuation.score;
  const rawMaxPoints = demand.maxObserved + issueQuality.maxObserved + valuation.maxObserved;
  const coveragePct = Math.min(100, Math.round((rawMaxPoints / 100) * 100));

  let totalScore = rawMaxPoints > 0 ? Math.round((rawObserved / rawMaxPoints) * 100) : 0;
  totalScore = Math.min(100, Math.max(0, totalScore));

  const dataConfidence: IpoDataConfidence =
    valuation.hasValuationData && coveragePct >= 75
      ? "HIGH"
      : coveragePct >= 60
        ? "MEDIUM"
        : "LOW";

  const guardrails: string[] = [];

  if (demand.specNiiPenalty) {
    guardrails.push("Small-HNI (sNII) hype outpaces Big-HNI (bNII) conviction (-2 demand pts)");
  }
  if (demand.frothPenalty > 0) {
    guardrails.push(`Retail/QIB froth divergence detected (-${demand.frothPenalty} demand pts)`);
  }
  if (valuation.stretchedPePenalty) {
    guardrails.push("Stretched P/E (>1.4x peer) with weak QIB demand (-5 valuation pts)");
  }
  if (!valuation.hasValuationData) {
    guardrails.push("Valuation & financial KPIs pending — score normalized across live NSE data (max verdict: APPLY)");
  }
  if (ipo.issueType === "SME") {
    guardrails.push("SME high-risk issue — thinner liquidity & higher discount rate (max verdict: APPLY)");
  }
  if (timing.actionTiming === "WAIT_FOR_DAY_3") {
    guardrails.push("Preliminary score — wait for final day (after 2:00 PM IST) for institutional QIB bids");
  }

  // Hard Final-Day QIB conviction floor prevents retail-hype traps.
  if (timing.isFinalOrClosed) {
    if (ipo.qibSub < 1.0 && totalScore >= hurdles.neutral) {
      totalScore = hurdles.neutral - 1;
      guardrails.push("Final-day QIB < 1.0x — hard capped at AVOID");
    } else if (ipo.qibSub < 1.5 && totalScore >= hurdles.apply) {
      totalScore = hurdles.apply - 1;
      guardrails.push("Final-day QIB < 1.5x — hard capped at NEUTRAL");
    }
  }

  if (hurdles.isDefensive) {
    guardrails.push(`Defensive market regime — APPLY hurdle raised to ${hurdles.apply}/100`);
  }

  return {
    demandScore: demand.score,
    gmpScore: 0,
    valuationScore: valuation.score,
    issueQualityScore: issueQuality.score,
    totalScore,
    rawMaxPoints,
    coveragePct,
    dataConfidence,
    actionTiming: timing.actionTiming,
    guardrails,
    hurdleApplied: hurdles.apply,
  };
}

/**
 * Determine the conviction verdict with regime, confidence, and SME safety caps.
 */
export function determineIpoVerdict(
  totalScore: number,
  options?: {
    marketRegime?: string;
    dataConfidence?: IpoDataConfidence;
    issueType?: IpoDetails["issueType"];
  },
): IpoVerdict {
  const hurdles = getRegimeHurdles(options?.marketRegime);
  let verdict: IpoVerdict = "AVOID";
  if (totalScore >= hurdles.strongApply) verdict = "STRONG_APPLY";
  else if (totalScore >= hurdles.apply) verdict = "APPLY";
  else if (totalScore >= hurdles.neutral) verdict = "NEUTRAL";

  // Never grant maximum conviction blind to valuation or on illiquid SME listings.
  if (verdict === "STRONG_APPLY" && (options?.dataConfidence === "MEDIUM" || options?.dataConfidence === "LOW")) {
    verdict = "APPLY";
  }
  if (verdict === "STRONG_APPLY" && options?.issueType === "SME") {
    verdict = "APPLY";
  }

  return verdict;
}

/**
 * Determine recommended strategy.
 */
export function determineIpoStrategy(
  verdict: IpoVerdict,
  ipo: Pick<IpoDetails, "ronwPct" | "debtToEquity" | "peRatio" | "industryPe">,
): IpoStrategy {
  if (verdict === "AVOID") return "AVOID";

  const isCompounder =
    (ipo.ronwPct ?? 0) >= 18 &&
    (ipo.debtToEquity ?? 1) <= 0.5 &&
    ipo.peRatio != null &&
    ipo.industryPe != null &&
    ipo.peRatio <= ipo.industryPe * 1.1;

  if (verdict === "STRONG_APPLY" && isCompounder) {
    return "LONG_TERM";
  }

  return "LISTING_GAINS";
}

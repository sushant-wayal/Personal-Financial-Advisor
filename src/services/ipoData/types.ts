/**
 * ipoData/types.ts — Core TypeScript definitions for North IPO Intelligence.
 */

export type IpoStatus = "UPCOMING" | "OPEN" | "CLOSED" | "ALLOTTED" | "LISTED";
export type IpoIssueType = "MAINBOARD" | "SME";
export type GmpTrend = "RISING" | "STABLE" | "FALLING"; // Legacy DB field
export type IpoVerdict = "STRONG_APPLY" | "APPLY" | "NEUTRAL" | "AVOID";
export type IpoStrategy = "LISTING_GAINS" | "LONG_TERM" | "AVOID";
export type IpoApplicationStatus = "APPLIED" | "ALLOTTED" | "NOT_ALLOTTED" | "WITHDRAWN";
export type IpoActionTiming = "UPCOMING" | "WAIT_FOR_DAY_3" | "ACTIONABLE";
export type IpoDataConfidence = "HIGH" | "MEDIUM" | "LOW";

export interface IpoDetails {
  id?: string;
  companyName: string;
  symbol: string;
  exchange: "NSE" | "BSE" | "BOTH";
  issueType: IpoIssueType;

  // Key Dates (YYYY-MM-DD string or Date)
  openDate: string | Date;
  closeDate: string | Date;
  allotmentDate?: string | Date | null;
  refundsDate?: string | Date | null;
  dematCreditDate?: string | Date | null;
  listingDate?: string | Date | null;

  // Sizing & Pricing
  priceFloor: number;
  priceCap: number;
  lotSize: number;
  minInvestment: number;
  issueSizeCr: number;
  freshIssueCr: number;
  ofsCr: number;

  // Sentiment & Subscriptions (Consolidated NSE+BSE where available)
  gmpAmount: number;
  gmpPercent: number;
  gmpTrend: GmpTrend;
  qibSub: number;
  niiSub: number;
  bNiiSub?: number | null;
  sNiiSub?: number | null;
  qibMfSharePct?: number | null;
  qibDfiSharePct?: number | null;
  hasAnchor?: boolean | null;
  anchorSizeCr?: number | null;
  retailSub: number;
  totalSub: number;

  // Financial Health
  peRatio?: number | null;
  industryPe?: number | null;
  revenueGrowthPct?: number | null;
  patMarginPct?: number | null;
  ronwPct?: number | null;
  debtToEquity?: number | null;

  // Status & Analysis
  status: IpoStatus;
  listingPrice?: number | null;
  listingGainPct?: number | null;
  rhpUrl?: string | null;
  summaryThesis?: string | null;
  keyRisks?: string[];
}

export interface IpoScoreBreakdown {
  demandScore: number;       // 0 - 45 (observed points)
  gmpScore: number;          // Deprecated: always 0
  valuationScore: number;    // 0 - 30 (observed points)
  issueQualityScore: number; // 0 - 25 (observed points)
  totalScore: number;        // 0 - 100 (confidence-normalized & guardrailed)
  rawMaxPoints?: number;     // Sum of observed max weights (out of 100)
  coveragePct?: number;      // 0 - 100
  dataConfidence?: IpoDataConfidence;
  actionTiming?: IpoActionTiming;
  guardrails?: string[];     // Active minimal-risk caps/penalties applied
  hurdleApplied?: number;    // Regime-adjusted APPLY threshold
}

export interface IpoRecommendationItemData {
  ipoId: string;
  symbol: string;
  companyName: string;
  issueType: IpoIssueType;
  exchange: string;
  priceCap: number;
  lotSize: number;
  minInvestment: number;
  openDate: string;
  closeDate: string;
  listingDate?: string | null;

  isBestPick: boolean;
  score: IpoScoreBreakdown;
  verdict: IpoVerdict;
  strategy: IpoStrategy;
  actionTiming?: IpoActionTiming;
  dataConfidence?: IpoDataConfidence;
  coveragePct?: number;
  freshIssuePct?: number | null;
  hasAnchor?: boolean | null;
  anchorSizeCr?: number | null;
  isHighRiskSme?: boolean;
  guardrails?: string[];
  expectedListingGain: number; // Legacy field (0; GMP deprecated)

  recommendedLots: number;
  recommendedBidPrice: number;
  requiredCapital: number;
  userCanAfford: boolean;

  gmpAmount: number;
  gmpPercent: number;
  gmpTrend: GmpTrend;
  qibSub: number;
  niiSub: number;
  bNiiSub?: number | null;
  sNiiSub?: number | null;
  qibMfSharePct?: number | null;
  qibDfiSharePct?: number | null;
  retailSub: number;
  totalSub: number;

  reasonsFor: string[];
  reasonsAgainst: string[];
  aiThesis?: string | null;
}

export interface IpoRunResult {
  id: string;
  sessionDate: string;
  marketRegime: string;
  totalOpenIpos: number;
  bestIpoSymbol: string | null;
  bestIpoVerdict: string | null;
  aiSynthesis: string | null;
  bestPick: IpoRecommendationItemData | null;
  openIpos: IpoRecommendationItemData[];
  upcomingIpos: IpoDetails[];
  closedIpos: IpoDetails[];
  personalBudget: {
    deployableBudget: number;
    financialPhase: string;
    canAffordOneLot: boolean;
    minimumLotRequired: number;
  };
}

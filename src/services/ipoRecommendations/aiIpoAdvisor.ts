/**
 * ipoRecommendations/aiIpoAdvisor.ts — AI Prospectus & Risk Explanation Layer.
 *
 * Uses Gemini to generate explainable, institutional-grade rationale for
 * the deterministic, zero-GMP IPO recommendations and Best Pick selection.
 */

import { generateText } from "../gemini";
import type { IpoRecommendationItemData } from "../ipoData/types";

export async function generateAiIpoBriefing(params: {
  marketRegime: string;
  financialPhase: string;
  deployableCapital: number;
  bestPick: IpoRecommendationItemData | null;
  openIpos: IpoRecommendationItemData[];
}): Promise<string> {
  if (!params.bestPick) {
    return generateFallbackIpoBriefing(params);
  }

  const bp = params.bestPick;
  const freshLabel = bp.freshIssuePct != null ? `${bp.freshIssuePct.toFixed(0)}% Fresh / ${(100 - bp.freshIssuePct).toFixed(0)}% OFS` : "Split pending";
  const anchorLabel = bp.hasAnchor === true ? (bp.anchorSizeCr ? `Yes (₹${bp.anchorSizeCr.toFixed(0)} Cr)` : "Yes") : bp.hasAnchor === false ? "No" : "Unreported";
  const niiDetail = bp.bNiiSub != null ? `bNII ${bp.bNiiSub}x / sNII ${bp.sNiiSub ?? 0}x` : `NII ${bp.niiSub}x`;

  const prompt = `
You are the North IPO Intelligence AI Advisor, an institutional equity analyst covering the Indian primary IPO market.
Analyze today's open IPO opportunities using ONLY verified exchange data (do NOT reference or invent grey market premium / GMP).

CONTEXT:
- Macro Market Regime: ${params.marketRegime}
- User's Financial Phase: ${params.financialPhase}
- Deployable Cash Surplus: ₹${params.deployableCapital.toLocaleString("en-IN")}
- Available Open IPOs Today: ${params.openIpos.length}

TOP SELECTED RECOMMENDATION:
- Company: ${bp.companyName} (${bp.symbol}, ${bp.issueType})
- Verdict: ${bp.verdict} (Data Confidence: ${bp.dataConfidence ?? "MEDIUM"})
- Composite Score: ${bp.score.totalScore}/100 (Demand ${bp.score.demandScore}/45, Structure ${bp.score.issueQualityScore}/25, Valuation ${bp.score.valuationScore}/30)
- Strategy: ${bp.strategy}
- Structure: ${freshLabel} | Anchor Book: ${anchorLabel}
- Consolidated Subscription: QIB ${bp.qibSub}x | ${niiDetail} | Retail ${bp.retailSub}x | Total ${bp.totalSub}x
- Minimum Investment for 1 Lot: ₹${bp.minInvestment.toLocaleString("en-IN")} (Lot Size: ${bp.lotSize} shares @ Cut-off ₹${bp.priceCap})

OTHER OPEN IPOS CONSIDERED:
${params.openIpos
  .filter((i) => i.symbol !== bp.symbol)
  .map(
    (i) =>
      `- ${i.companyName} (${i.symbol}, ${i.issueType}): Score ${i.score.totalScore}/100, Verdict ${i.verdict}, QIB ${i.qibSub}x, Total Sub ${i.totalSub}x, Timing ${i.actionTiming ?? "ACTIONABLE"}`,
  )
  .join("\n") || "None (Single open issue)"}

INSTRUCTIONS:
1. Provide a sharp 2-paragraph executive synthesis explaining why ${bp.companyName} stands out based on institutional demand (QIB/bNII), anchor backing, and issue structure.
2. Address the Bidding Strategy: recommend bidding on the final day after 2:00 PM IST at the Cut-Off price (₹${bp.priceCap}) for 1 Lot per PAN under SEBI allotment rules.
3. Highlight key risks (OFS component, missing valuation KPIs if confidence is not HIGH, SME illiquidity if applicable).
4. Strictly do NOT mention GMP or guarantee listing profits/allotment.
`;

  try {
    const res = await generateText(prompt, {
      complexity: "simple",
      temperature: 0.2,
    });
    return res.text?.trim() || generateFallbackIpoBriefing(params);
  } catch (err) {
    console.warn("[aiIpoAdvisor] Gemini fallback triggered:", err);
    return generateFallbackIpoBriefing(params);
  }
}

export function generateFallbackIpoBriefing(params: {
  marketRegime: string;
  bestPick: IpoRecommendationItemData | null;
  openIpos: IpoRecommendationItemData[];
  deployableCapital: number;
}): string {
  if (!params.bestPick) {
    const allWaiting =
      params.openIpos.length > 0 && params.openIpos.every((i) => i.actionTiming === "WAIT_FOR_DAY_3");
    if (allWaiting) {
      return `### Market Overview: Wait for Day 3 Institutional Bids\n\nAll ${params.openIpos.length} open IPOs are in early bidding days. In India, 70–80% of institutional (QIB) bids arrive in the final 3–4 hours of Day 3. Because retail allotment is lottery-based per PAN, waiting until **Day 3 after 2:00 PM IST** costs no upside and materially lowers discount-listing risk.`;
    }
    return `### Market Overview: No Qualifying Issues Today\n\nThere are currently no open Indian IPOs that satisfy North's risk-adjusted hurdle (${params.marketRegime} regime). Preserving liquidity is recommended until well-backed issues clear institutional conviction thresholds.`;
  }

  const { bestPick } = params;
  const freshText = bestPick.freshIssuePct != null ? `${Math.round(bestPick.freshIssuePct)}% Fresh Issue` : "structure pending";
  const anchorText = bestPick.hasAnchor ? "confirmed anchor book" : "no reported anchor book";
  return `### Executive Briefing: ${bestPick.companyName} (${bestPick.symbol})

**Top Recommendation**: ${bestPick.companyName} leads today's open issues with a composite score of **${bestPick.score.totalScore}/100** (**${bestPick.verdict.replace(/_/g, " ")}**, data confidence: **${bestPick.dataConfidence ?? "MEDIUM"}**).

- **Institutional Traction**: Consolidated **${bestPick.qibSub}x QIB**, **${bestPick.bNiiSub != null ? `${bestPick.bNiiSub}x bNII` : `${bestPick.niiSub}x NII`}**, and **${bestPick.totalSub}x** total subscription.
- **Issue Structure**: ${freshText} with ${anchorText} (${bestPick.issueType}).
- **Application Strategy**: Bid **1 Lot (${bestPick.lotSize} shares @ ₹${bestPick.priceCap} cut-off = ₹${bestPick.minInvestment.toLocaleString("en-IN")})** on the final day after 2:00 PM IST. Retail allotment in oversubscribed issues is lottery-based per unique PAN.`;
}

/**
 * ipoRecommendations/index.ts — Primary IPO Recommendation Orchestrator.
 *
 * Daily orchestration pipeline for North IPO Intelligence.
 * Answers the core questions:
 * 1. Which Indian IPOs are open to apply today?
 * 2. Which single open IPO is the undisputed BEST to apply to (or AVOID ALL)?
 * 3. What strategy, cut-off bid, and lot sizing align with user's financial phase?
 */

import { prisma } from "../../lib/prisma";
import {
  getOpenIpos,
  getUpcomingIpos,
  getClosedAndListedIpos,
  formatIstDateStr,
  normalizeDate,
} from "../ipoData";
import type {
  IpoRecommendationItemData,
  IpoRunResult,
} from "../ipoData/types";
import {
  computeCompositeIpoScore,
  determineIpoVerdict,
  determineIpoStrategy,
  getIpoBiddingTiming,
  getRegimeHurdles,
} from "../ipoAnalysis/scoring";
import { detectMarketRegime } from "../stockAnalysis/regime";
import { calculateCapitalAllocation } from "../stockRisk";
import { generateAiIpoBriefing } from "./aiIpoAdvisor";

/**
 * Generates or retrieves today's single daily IPO recommendation run.
 *
 * Daily Run Policy (Identical to Secondary Stock Engine):
 * 1. At most one recommendation plan per calendar day (keyed to Indian Standard Time date).
 * 2. Runs DAILY (365 days a year, including weekends and exchange holidays) because primary market
 *    offerings, institutional subscriptions, and bidding schedules span calendar timelines.
 * 3. Once generated for the day, subsequent queries obey and re-serve the persisted daily run.
 * 4. If an IPO application has been recorded for today, the session is locked to prevent shifting
 *    recommendations after user action.
 */
export async function generateDailyIpoRecommendations(options?: {
  forceRerun?: boolean;
}): Promise<IpoRunResult> {
  const now = new Date();
  const sessionDateStr = formatIstDateStr(now);
  const sessionDateObj = normalizeDate(sessionDateStr);

  // Check if a run already exists for today's session date
  const existingRun = await prisma.ipoRecommendationRun.findUnique({
    where: { sessionDate: sessionDateObj },
    include: {
      items: {
        include: { ipo: true },
      },
    },
  });

  if (existingRun) {
    const todayStart = new Date(`${sessionDateStr}T00:00:00.000+05:30`);
    const todayEnd = new Date(`${sessionDateStr}T23:59:59.999+05:30`);
    const hasTodayApplications = await prisma.ipoApplicationRecord.count({
      where: {
        applicationDate: {
          gte: todayStart,
          lte: todayEnd,
        },
      },
    });

    // If applications exist for today, lock and re-serve existing run.
    // If no applications exist and forceRerun is false, obey existing daily run.
    if (hasTodayApplications > 0 || !options?.forceRerun) {
      return formatPersistedIpoRun(existingRun);
    }
  }

  // 1. Fetch current Macro Market Regime
  const marketRegime = await detectMarketRegime();
  const hurdles = getRegimeHurdles(marketRegime);

  // 2. Fetch Personal Capital Allocation & Financial Phase
  const capitalAllocation = await calculateCapitalAllocation(marketRegime);
  const deployableBudget = capitalAllocation.eligibleNewPurchaseBudget;

  // 3. Load Open, Upcoming, and Closed IPOs for today
  const [openIpoList, upcomingIpos, closedIpos] = await Promise.all([
    getOpenIpos(now),
    getUpcomingIpos(now),
    getClosedAndListedIpos(now),
  ]);

  // 4. Score all open IPOs
  const scoredItems: IpoRecommendationItemData[] = [];

  for (const ipo of openIpoList) {
    const score = computeCompositeIpoScore(ipo, {
      marketRegime,
      referenceDate: sessionDateStr,
    });
    const verdict = determineIpoVerdict(score.totalScore, {
      marketRegime,
      dataConfidence: score.dataConfidence,
      issueType: ipo.issueType,
    });
    const strategy = determineIpoStrategy(verdict, ipo);
    const timing = getIpoBiddingTiming(ipo, sessionDateStr);

    const minInvestment = ipo.priceCap * ipo.lotSize;
    const canAfford = deployableBudget >= minInvestment;
    const splitTotal = ipo.freshIssueCr + ipo.ofsCr;
    const freshIssuePct = splitTotal > 0 ? Math.round((ipo.freshIssueCr / splitTotal) * 1000) / 10 : null;

    const reasonsFor: string[] = [];
    const reasonsAgainst: string[] = [];

    // Reasons For (official verifiable signals only)
    if (ipo.qibSub >= 5) {
      reasonsFor.push(`Strong institutional backing (${ipo.qibSub}x consolidated QIB subscription)`);
    }
    if ((ipo.qibMfSharePct ?? 0) > 0) {
      reasonsFor.push(`Domestic Mutual Funds hold ${(ipo.qibMfSharePct ?? 0).toFixed(1)}% of QIB bids`);
    }
    if ((ipo.bNiiSub ?? 0) >= 5) {
      reasonsFor.push(`High Big-HNI conviction (${ipo.bNiiSub}x bNII > ₹10L)`);
    }
    if (ipo.hasAnchor) {
      reasonsFor.push(
        ipo.anchorSizeCr
          ? `Anchor book confirmed (₹${ipo.anchorSizeCr.toFixed(0)} Cr locked 30–90 days)`
          : "Anchor investor tranche confirmed (30–90 day lock-in)",
      );
    }
    if ((ipo.ronwPct ?? 0) >= 15) {
      reasonsFor.push(`Strong return profile (RoNW ${(ipo.ronwPct ?? 0).toFixed(1)}%)`);
    }
    if (freshIssuePct != null && freshIssuePct >= 50) {
      reasonsFor.push(`Growth-oriented fresh issue (${Math.round(freshIssuePct)}% fresh capital)`);
    }

    // Reasons Against / Risks
    if (timing.isFinalOrClosed && ipo.qibSub < 1.5) {
      reasonsAgainst.push(`Weak final-day institutional demand (${ipo.qibSub}x QIB multiple)`);
    } else if (timing.actionTiming === "WAIT_FOR_DAY_3") {
      reasonsAgainst.push("Early bidding day — most QIB demand arrives on Day 3 after 2:00 PM IST");
    }
    if (ipo.retailSub >= 5 && ipo.qibSub < 1 && !timing.isEarlyDay1) {
      reasonsAgainst.push(`Retail hype outpaces QIB demand (${ipo.retailSub}x retail vs ${ipo.qibSub}x QIB)`);
    }
    if ((ipo.debtToEquity ?? 0) > 1.0) {
      reasonsAgainst.push(`Elevated balance sheet leverage (D/E ${(ipo.debtToEquity ?? 0).toFixed(2)})`);
    }
    if (freshIssuePct != null && freshIssuePct <= 30) {
      reasonsAgainst.push(`Heavy promoter/PE exit (Offer for Sale is ${Math.round(100 - freshIssuePct)}% of issue)`);
    }
    if (ipo.issueType === "SME") {
      reasonsAgainst.push("SME issue carries higher discount risk and thinner exit liquidity");
    }
    if (score.dataConfidence !== "HIGH") {
      reasonsAgainst.push("Valuation KPIs (P/E, RoNW, D/E) pending — verify RHP before bidding");
    }

    scoredItems.push({
      ipoId: ipo.id || "",
      symbol: ipo.symbol,
      companyName: ipo.companyName,
      issueType: ipo.issueType,
      exchange: ipo.exchange,
      priceCap: ipo.priceCap,
      lotSize: ipo.lotSize,
      minInvestment,
      openDate: typeof ipo.openDate === "string" ? ipo.openDate : ipo.openDate.toISOString().slice(0, 10),
      closeDate: typeof ipo.closeDate === "string" ? ipo.closeDate : ipo.closeDate.toISOString().slice(0, 10),
      listingDate: ipo.listingDate ? (typeof ipo.listingDate === "string" ? ipo.listingDate : ipo.listingDate.toISOString().slice(0, 10)) : null,
      isBestPick: false,
      score,
      verdict,
      strategy,
      actionTiming: score.actionTiming,
      dataConfidence: score.dataConfidence,
      coveragePct: score.coveragePct,
      freshIssuePct,
      hasAnchor: ipo.hasAnchor ?? null,
      anchorSizeCr: ipo.anchorSizeCr ?? null,
      isHighRiskSme: ipo.issueType === "SME",
      guardrails: score.guardrails,
      expectedListingGain: 0,
      recommendedLots: 1, // 1 lot per PAN optimization
      recommendedBidPrice: ipo.priceCap, // Cut-Off price
      requiredCapital: minInvestment,
      userCanAfford: canAfford,
      gmpAmount: 0,
      gmpPercent: 0,
      gmpTrend: "STABLE",
      qibSub: ipo.qibSub,
      niiSub: ipo.niiSub,
      bNiiSub: ipo.bNiiSub ?? null,
      sNiiSub: ipo.sNiiSub ?? null,
      qibMfSharePct: ipo.qibMfSharePct ?? null,
      qibDfiSharePct: ipo.qibDfiSharePct ?? null,
      retailSub: ipo.retailSub,
      totalSub: ipo.totalSub,
      reasonsFor,
      reasonsAgainst,
      aiThesis: ipo.summaryThesis,
    });
  }

  // 5. Sort by Composite Score descending (prefer Mainboard ties over SME)
  scoredItems.sort((a, b) => {
    if (b.score.totalScore !== a.score.totalScore) return b.score.totalScore - a.score.totalScore;
    if (a.issueType !== b.issueType) return a.issueType === "MAINBOARD" ? -1 : 1;
    return 0;
  });

  // 6. Designate the #1 Best Pick (Actionable Day-3 gate + regime hurdle + Mainboard-first SME guardrail)
  let bestPick: IpoRecommendationItemData | null = null;
  let bestVerdict = "AVOID_ALL";

  const actionablePool = scoredItems.filter(
    (item) =>
      item.actionTiming !== "WAIT_FOR_DAY_3" &&
      item.score.totalScore >= hurdles.apply &&
      (item.verdict === "STRONG_APPLY" || item.verdict === "APPLY"),
  );
  const qualifyingMainboard = actionablePool.filter((i) => i.issueType === "MAINBOARD");
  const qualifyingSme = actionablePool.filter(
    (i) => i.issueType === "SME" && i.userCanAfford && i.qibSub >= 5,
  );

  if (qualifyingMainboard.length > 0) {
    bestPick = qualifyingMainboard[0];
  } else if (qualifyingSme.length > 0) {
    bestPick = qualifyingSme[0];
  }

  if (bestPick) {
    bestPick.isBestPick = true;
    bestVerdict = bestPick.verdict;
  } else if (scoredItems.length > 0 && scoredItems.every((i) => i.actionTiming === "WAIT_FOR_DAY_3")) {
    bestVerdict = "WAIT_FOR_DAY_3";
  }

  // 7. Generate Gemini AI Synthesis
  let aiSynthesis: string | null = null;
  try {
    aiSynthesis = await generateAiIpoBriefing({
      marketRegime,
      financialPhase: capitalAllocation.financialPhase,
      deployableCapital: deployableBudget,
      bestPick,
      openIpos: scoredItems,
    });
  } catch (err) {
    console.warn("[ipoRecommendations] AI briefing fallback:", err);
  }

  // 8. Persist Run in Prisma
  const savedRun = await prisma.ipoRecommendationRun.upsert({
    where: { sessionDate: sessionDateObj },
    update: {
      marketRegime,
      totalOpenIpos: scoredItems.length,
      bestIpoSymbol: bestPick ? bestPick.symbol : null,
      bestIpoVerdict: bestVerdict,
      aiSynthesis,
      status: "COMPLETE",
    },
    create: {
      sessionDate: sessionDateObj,
      marketRegime,
      totalOpenIpos: scoredItems.length,
      bestIpoSymbol: bestPick ? bestPick.symbol : null,
      bestIpoVerdict: bestVerdict,
      aiSynthesis,
      status: "COMPLETE",
    },
  });

  // Re-sync recommendation items
  await prisma.ipoRecommendationItem.deleteMany({
    where: { runId: savedRun.id },
  });

  for (const item of scoredItems) {
    // Look up matching ipo record id if needed
    let dbIpoId = item.ipoId;
    if (!dbIpoId) {
      const match = await prisma.ipoListing.findUnique({
        where: { symbol: item.symbol },
      });
      if (match) dbIpoId = match.id;
    }

    if (dbIpoId) {
      await prisma.ipoRecommendationItem.create({
        data: {
          runId: savedRun.id,
          ipoId: dbIpoId,
          symbol: item.symbol,
          isBestPick: item.isBestPick,
          score: item.score.totalScore,
          verdict: item.verdict,
          strategy: item.strategy,
          expectedListingGain: item.expectedListingGain,
          demandScore: item.score.demandScore,
          gmpScore: item.score.gmpScore,
          valuationScore: item.score.valuationScore,
          issueQualityScore: item.score.issueQualityScore,
          recommendedLots: item.recommendedLots,
          recommendedBidPrice: item.recommendedBidPrice,
          requiredCapital: item.requiredCapital,
          userCanAfford: item.userCanAfford,
          reasonsFor: JSON.stringify(item.reasonsFor),
          reasonsAgainst: JSON.stringify(item.reasonsAgainst),
          aiThesis: item.aiThesis,
        },
      });
    }
  }

  const minRequired = bestPick ? bestPick.minInvestment : 15000;

  return {
    id: savedRun.id,
    sessionDate: sessionDateStr,
    marketRegime,
    totalOpenIpos: scoredItems.length,
    bestIpoSymbol: bestPick ? bestPick.symbol : null,
    bestIpoVerdict: bestVerdict,
    aiSynthesis,
    bestPick,
    openIpos: scoredItems,
    upcomingIpos,
    closedIpos,
    personalBudget: {
      deployableBudget,
      financialPhase: capitalAllocation.financialPhase,
      canAffordOneLot: deployableBudget >= minRequired,
      minimumLotRequired: minRequired,
    },
  };
}

export async function formatPersistedIpoRun(run: any): Promise<IpoRunResult> {
  const sessionDateStr = run.sessionDate.toISOString().slice(0, 10);
  const hurdles = getRegimeHurdles(run.marketRegime || "NEUTRAL");
  const [upcomingIpos, closedIpos] = await Promise.all([
    getUpcomingIpos(run.sessionDate),
    getClosedAndListedIpos(run.sessionDate),
  ]);

  const items: IpoRecommendationItemData[] = (run.items || []).map((dbItem: any) => {
    const ipo = dbItem.ipo;
    let reasonsFor: string[] = [];
    let reasonsAgainst: string[] = [];
    try {
      reasonsFor = JSON.parse(dbItem.reasonsFor || "[]");
      reasonsAgainst = JSON.parse(dbItem.reasonsAgainst || "[]");
    } catch {
      // keep empty
    }

    const openDate = ipo?.openDate ? ipo.openDate.toISOString().slice(0, 10) : sessionDateStr;
    const closeDate = ipo?.closeDate ? ipo.closeDate.toISOString().slice(0, 10) : sessionDateStr;
    const timing = getIpoBiddingTiming({ openDate, closeDate }, sessionDateStr);
    const freshIssueCr = ipo?.freshIssueCr ?? 0;
    const ofsCr = ipo?.ofsCr ?? 0;
    const freshIssuePct = freshIssueCr + ofsCr > 0 ? Math.round((freshIssueCr / (freshIssueCr + ofsCr)) * 1000) / 10 : null;
    const recomputed = ipo
      ? computeCompositeIpoScore(
          {
            companyName: ipo.companyName,
            symbol: ipo.symbol,
            exchange: ipo.exchange,
            issueType: ipo.issueType,
            openDate,
            closeDate,
            priceFloor: ipo.priceFloor,
            priceCap: ipo.priceCap,
            lotSize: ipo.lotSize,
            minInvestment: ipo.minInvestment,
            issueSizeCr: ipo.issueSizeCr,
            freshIssueCr,
            ofsCr,
            gmpAmount: 0,
            gmpPercent: 0,
            gmpTrend: "STABLE",
            qibSub: ipo.qibSub ?? 0,
            niiSub: ipo.niiSub ?? 0,
            bNiiSub: ipo.bNiiSub ?? null,
            sNiiSub: ipo.sNiiSub ?? null,
            qibMfSharePct: ipo.qibMfSharePct ?? null,
            qibDfiSharePct: ipo.qibDfiSharePct ?? null,
            hasAnchor: ipo.hasAnchor ?? null,
            anchorSizeCr: ipo.anchorSizeCr ?? null,
            retailSub: ipo.retailSub ?? 0,
            totalSub: ipo.totalSub ?? 0,
            peRatio: ipo.peRatio ?? null,
            industryPe: ipo.industryPe ?? null,
            revenueGrowthPct: ipo.revenueGrowthPct ?? null,
            patMarginPct: ipo.patMarginPct ?? null,
            ronwPct: ipo.ronwPct ?? null,
            debtToEquity: ipo.debtToEquity ?? null,
            status: ipo.status,
          },
          { marketRegime: run.marketRegime, referenceDate: sessionDateStr },
        )
      : null;

    return {
      ipoId: dbItem.ipoId,
      symbol: dbItem.symbol,
      companyName: ipo?.companyName || dbItem.symbol,
      issueType: ipo?.issueType || "MAINBOARD",
      exchange: ipo?.exchange || "NSE",
      priceCap: ipo?.priceCap || dbItem.recommendedBidPrice,
      lotSize: ipo?.lotSize || 1,
      minInvestment: ipo?.minInvestment || dbItem.requiredCapital,
      openDate,
      closeDate,
      listingDate: ipo?.listingDate ? ipo.listingDate.toISOString().slice(0, 10) : null,
      isBestPick: dbItem.isBestPick,
      score: {
        demandScore: dbItem.demandScore,
        gmpScore: 0,
        valuationScore: dbItem.valuationScore,
        issueQualityScore: dbItem.issueQualityScore,
        totalScore: dbItem.score,
        rawMaxPoints: recomputed?.rawMaxPoints,
        coveragePct: recomputed?.coveragePct,
        dataConfidence: recomputed?.dataConfidence,
        actionTiming: recomputed?.actionTiming ?? timing.actionTiming,
        guardrails: recomputed?.guardrails,
        hurdleApplied: hurdles.apply,
      },
      verdict: dbItem.verdict,
      strategy: dbItem.strategy,
      actionTiming: recomputed?.actionTiming ?? timing.actionTiming,
      dataConfidence: recomputed?.dataConfidence,
      coveragePct: recomputed?.coveragePct,
      freshIssuePct,
      hasAnchor: ipo?.hasAnchor ?? null,
      anchorSizeCr: ipo?.anchorSizeCr ?? null,
      isHighRiskSme: (ipo?.issueType || "MAINBOARD") === "SME",
      guardrails: recomputed?.guardrails,
      expectedListingGain: 0,
      recommendedLots: dbItem.recommendedLots,
      recommendedBidPrice: dbItem.recommendedBidPrice,
      requiredCapital: dbItem.requiredCapital,
      userCanAfford: dbItem.userCanAfford,
      gmpAmount: 0,
      gmpPercent: 0,
      gmpTrend: "STABLE",
      qibSub: ipo?.qibSub || 0,
      niiSub: ipo?.niiSub || 0,
      bNiiSub: ipo?.bNiiSub ?? null,
      sNiiSub: ipo?.sNiiSub ?? null,
      qibMfSharePct: ipo?.qibMfSharePct ?? null,
      qibDfiSharePct: ipo?.qibDfiSharePct ?? null,
      retailSub: ipo?.retailSub || 0,
      totalSub: ipo?.totalSub || 0,
      reasonsFor,
      reasonsAgainst,
      aiThesis: dbItem.aiThesis || ipo?.summaryThesis,
    };
  });

  const bestPick = items.find((i) => i.isBestPick) || null;
  const capitalAllocation = await calculateCapitalAllocation(run.marketRegime || "NEUTRAL");
  const deployableBudget = capitalAllocation.eligibleNewPurchaseBudget;
  const minRequired = bestPick ? bestPick.minInvestment : 15000;

  return {
    id: run.id,
    sessionDate: sessionDateStr,
    marketRegime: run.marketRegime,
    totalOpenIpos: run.totalOpenIpos,
    bestIpoSymbol: run.bestIpoSymbol,
    bestIpoVerdict: run.bestIpoVerdict,
    aiSynthesis: run.aiSynthesis,
    bestPick,
    openIpos: items,
    upcomingIpos,
    closedIpos,
    personalBudget: {
      deployableBudget,
      financialPhase: capitalAllocation.financialPhase,
      canAffordOneLot: deployableBudget >= minRequired,
      minimumLotRequired: minRequired,
    },
  };
}

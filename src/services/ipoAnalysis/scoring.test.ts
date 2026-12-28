import { describe, it, expect } from "vitest";
import {
  calculateDemandScore,
  calculateIssueQualityScore,
  calculateValuationScore,
  computeCompositeIpoScore,
  determineIpoStrategy,
  determineIpoVerdict,
  getIpoBiddingTiming,
  getRegimeHurdles,
} from "./scoring";
import { parseNseIssueStructure } from "../ipoData/liveSync";
import type { IpoDetails } from "../ipoData/types";

describe("IPO Scoring Engine (Zero-GMP, Minimal-Risk)", () => {
  describe("calculateDemandScore", () => {
    it("awards full 45 points for strong QIB, MF/DFI mix, bNII, and breadth", () => {
      const res = calculateDemandScore(
        {
          qibSub: 55,
          niiSub: 30,
          bNiiSub: 25,
          sNiiSub: 18,
          qibMfSharePct: 22,
          qibDfiSharePct: 10,
          totalSub: 28,
          retailSub: 5,
        },
        { isEarlyDay1: false, isFinalOrClosed: true },
      );
      expect(res.score).toBe(45);
      expect(res.maxObserved).toBe(45);
      expect(res.frothPenalty).toBe(0);
      expect(res.specNiiPenalty).toBe(false);
    });

    it("falls back to aggregate NII capped at 8 pts when bNII split is unavailable", () => {
      const res = calculateDemandScore(
        {
          qibSub: 25,
          niiSub: 12,
          totalSub: 16,
          retailSub: 3,
        },
        { isEarlyDay1: false, isFinalOrClosed: true },
      );
      // QIB 21 + NII fallback 6 (max 8) + breadth 5 = 32 / 38
      expect(res.score).toBe(32);
      expect(res.maxObserved).toBe(38);
    });

    it("penalizes speculative sNII hype and retail/QIB froth divergence on Day 2/3", () => {
      const res = calculateDemandScore(
        {
          qibSub: 0.4,
          niiSub: 6,
          bNiiSub: 2,
          sNiiSub: 10,
          qibMfSharePct: 0,
          qibDfiSharePct: 0,
          totalSub: 7,
          retailSub: 12,
        },
        { isEarlyDay1: false, isFinalOrClosed: true },
      );
      expect(res.specNiiPenalty).toBe(true);
      expect(res.frothPenalty).toBe(12);
      expect(res.score).toBe(0);
    });

    it("does NOT apply froth divergence penalty on Day 1", () => {
      const res = calculateDemandScore(
        {
          qibSub: 0,
          niiSub: 2,
          retailSub: 8,
          totalSub: 3,
        },
        { isEarlyDay1: true, isFinalOrClosed: false },
      );
      expect(res.frothPenalty).toBe(0);
    });
  });

  describe("calculateIssueQualityScore", () => {
    it("rewards high fresh issue, confirmed anchor, Mainboard, and sweet-spot size", () => {
      const res = calculateIssueQualityScore({
        freshIssueCr: 800,
        ofsCr: 200,
        issueSizeCr: 1000,
        hasAnchor: true,
        issueType: "MAINBOARD",
      });
      // Fresh 8 + Anchor 6 + Mainboard 6 + Size 5 = 25
      expect(res.score).toBe(25);
      expect(res.maxObserved).toBe(25);
      expect(res.freshIssuePct).toBe(80);
    });

    it("scores 100% OFS and SME issues lower without faking missing splits", () => {
      const ofs = calculateIssueQualityScore({
        freshIssueCr: 0,
        ofsCr: 430,
        issueSizeCr: 430,
        hasAnchor: true,
        issueType: "MAINBOARD",
      });
      expect(ofs.freshIssuePct).toBe(0);
      expect(ofs.score).toBe(17); // 0 + 6 + 6 + 5

      const sme = calculateIssueQualityScore({
        freshIssueCr: 21,
        ofsCr: 0,
        issueSizeCr: 21,
        hasAnchor: null,
        issueType: "SME",
      });
      // Fresh 8 + Board 0 + Size(<25Cr) 0 = 8 / 19 (anchor omitted)
      expect(sme.score).toBe(8);
      expect(sme.maxObserved).toBe(19);
    });
  });

  describe("calculateValuationScore", () => {
    it("awards full 30 points for discounted, profitable, growing, low-debt issue", () => {
      const res = calculateValuationScore({
        peRatio: 20,
        industryPe: 35,
        ronwPct: 22,
        patMarginPct: 14,
        revenueGrowthPct: 30,
        debtToEquity: 0.15,
        qibSub: 10,
      });
      expect(res.score).toBe(30);
      expect(res.maxObserved).toBe(30);
      expect(res.hasValuationData).toBe(true);
    });

    it("treats all-null valuation fields as missing instead of zero", () => {
      const res = calculateValuationScore({
        peRatio: null,
        industryPe: null,
        ronwPct: null,
        patMarginPct: null,
        revenueGrowthPct: null,
        debtToEquity: null,
        qibSub: 12,
      });
      expect(res.hasValuationData).toBe(false);
      expect(res.maxObserved).toBe(0);
      expect(res.score).toBe(0);
    });

    it("applies stretched P/E penalty on final day with weak QIB", () => {
      const res = calculateValuationScore(
        {
          peRatio: 60,
          industryPe: 30,
          ronwPct: 12,
          patMarginPct: 8,
          revenueGrowthPct: 10,
          debtToEquity: 0.5,
          qibSub: 2,
        },
        { isFinalOrClosed: true },
      );
      expect(res.stretchedPePenalty).toBe(true);
      // 0 (PE) + 5 (prof) + 1 (rev) + 3 (D/E) - 5 (penalty) = 4
      expect(res.score).toBe(4);
    });
  });

  describe("computeCompositeIpoScore, Timing & Minimal-Risk Guardrails", () => {
    const waaree: IpoDetails = {
      companyName: "Waaree Energies",
      symbol: "WAAREE",
      exchange: "NSE",
      issueType: "MAINBOARD",
      openDate: "2026-10-21",
      closeDate: "2026-10-23",
      priceFloor: 1427,
      priceCap: 1503,
      lotSize: 9,
      minInvestment: 13527,
      issueSizeCr: 4321,
      freshIssueCr: 3600,
      ofsCr: 721,
      gmpAmount: 0,
      gmpPercent: 0,
      gmpTrend: "STABLE",
      qibSub: 27.8,
      niiSub: 19.4,
      retailSub: 6.8,
      totalSub: 18.2,
      peRatio: 32,
      industryPe: 48,
      revenueGrowthPct: 68,
      patMarginPct: 11,
      ronwPct: 22,
      debtToEquity: 0.18,
      status: "OPEN",
    };

    it("scores strong Mainboard IPO as STRONG_APPLY and LONG_TERM when valuation is present", () => {
      const score = computeCompositeIpoScore(waaree, { marketRegime: "BULLISH", referenceDate: "2026-10-23" });
      expect(score.gmpScore).toBe(0);
      expect(score.dataConfidence).toBe("HIGH");
      expect(score.totalScore).toBeGreaterThanOrEqual(85);

      const verdict = determineIpoVerdict(score.totalScore, {
        marketRegime: "BULLISH",
        dataConfidence: score.dataConfidence,
        issueType: waaree.issueType,
      });
      expect(verdict).toBe("STRONG_APPLY");
      expect(determineIpoStrategy(verdict, waaree)).toBe("LONG_TERM");
    });

    it("caps verdict at APPLY when valuation data is missing or issue is SME", () => {
      const noVal: IpoDetails = {
        ...waaree,
        peRatio: null,
        industryPe: null,
        revenueGrowthPct: null,
        patMarginPct: null,
        ronwPct: null,
        debtToEquity: null,
        hasAnchor: true,
        qibSub: 60,
        bNiiSub: 30,
        qibMfSharePct: 30,
      };
      const score = computeCompositeIpoScore(noVal, { referenceDate: "2026-10-23" });
      expect(score.dataConfidence).toBe("MEDIUM");
      expect(score.totalScore).toBeGreaterThanOrEqual(90);
      expect(
        determineIpoVerdict(score.totalScore, {
          dataConfidence: score.dataConfidence,
          issueType: "MAINBOARD",
        }),
      ).toBe("APPLY");

      expect(
        determineIpoVerdict(95, {
          dataConfidence: "HIGH",
          issueType: "SME",
        }),
      ).toBe("APPLY");
    });

    it("hard-caps final-day QIB < 1.0x at AVOID even with massive retail hype", () => {
      const trap: IpoDetails = {
        ...waaree,
        qibSub: 0.5,
        niiSub: 10,
        retailSub: 25,
        totalSub: 12,
      };
      const score = computeCompositeIpoScore(trap, { marketRegime: "NEUTRAL", referenceDate: "2026-10-23" });
      expect(score.totalScore).toBeLessThan(50);
      expect(determineIpoVerdict(score.totalScore, { marketRegime: "NEUTRAL" })).toBe("AVOID");
    });

    it("marks Day 1/2 open issues as WAIT_FOR_DAY_3 and raises hurdles in bearish regime", () => {
      expect(getIpoBiddingTiming(waaree, "2026-10-21").actionTiming).toBe("WAIT_FOR_DAY_3");
      expect(getIpoBiddingTiming(waaree, "2026-10-23").actionTiming).toBe("ACTIONABLE");
      expect(getRegimeHurdles("BEARISH").apply).toBe(73);
      expect(getRegimeHurdles("NEUTRAL").apply).toBe(65);
    });
  });

  describe("parseNseIssueStructure", () => {
    it("parses exact Oswal Cables Fresh + OFS + Anchor text", () => {
      const parsed = parseNseIssueStructure({
        issueSizeText:
          "Initial Public offer comprising of Fresh issue aggregating up to Rs. 3,000.00 million and Offer for Sale of up to 12,736,000 Equity shares (Anchor Allocation portion of 1,23,11,365 Equity Shares)",
        issueTypeLabel: "Offer for Sale + Fresh Issue",
        priceCap: 106,
        hasAnchorLink: true,
        hasIssueInfoRows: true,
      });
      expect(parsed.freshIssueCr).toBe(300);
      expect(parsed.ofsCr).toBeCloseTo(135, 1);
      expect(parsed.hasAnchor).toBe(true);
      expect(parsed.anchorSizeCr).toBeCloseTo(130.5, 1);
    });

    it("handles NSE typo 'Offer of sale' on pure OFS issue", () => {
      const parsed = parseNseIssueStructure({
        issueSizeText:
          "Initial Public Offering comprising of Offer of sale up to 16,191,500 Equity Shares. (Including Anchor allocation portion of 48,57,450 Equity Shares)",
        issueTypeLabel: "Offer for Sale",
        priceCap: 265,
        hasAnchorLink: true,
        hasIssueInfoRows: true,
      });
      expect(parsed.freshIssueCr).toBe(0);
      expect(parsed.ofsCr).toBeCloseTo(429.07, 1);
      expect(parsed.hasAnchor).toBe(true);
    });

    it("parses Indian-comma Fresh + OFS split (SFIL)", () => {
      const parsed = parseNseIssueStructure({
        issueSizeText:
          "Initial Public offer comprising of Fresh issue up to 2,12,00,000 Equity Shares and Offer for Sale upto 52,00,000 Equity Shares (Including Employee Reservation upto 1,00,000 Equity Shares)",
        issueTypeLabel: "Offer for Sale + Fresh Issue",
        priceCap: 57,
        hasAnchorLink: false,
        hasIssueInfoRows: true,
      });
      expect(parsed.freshIssueCr).toBeCloseTo(120.84, 1);
      expect(parsed.ofsCr).toBeCloseTo(29.64, 1);
      expect(parsed.hasAnchor).toBe(false);
    });
  });
});

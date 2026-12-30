import { describe, it, expect } from "vitest";
import { calculatePositionSize, checkTradeEligibility } from "./index";

describe("stockRisk — Position Sizing & Hard Constraints", () => {
  it("calculates conservative whole-share position size capped by risk and capital", () => {
    // Available capital: ₹50,000, Total Portfolio: ₹200,000
    // Entry price: ₹2,500, Stop Loss: ₹2,400 (risk = ₹100/share)
    // Max position risk (2% of ₹200,000 = ₹4,000) -> 4,000 / 100 = 40 shares
    // Max single position capital (15% of ₹200,000 = ₹30,000) -> 30,000 / 2,500 = 12 shares
    // Available capital (₹50,000) -> min(50000, 30000) / 2500 = 12 shares
    const size = calculatePositionSize(
      "RELIANCE",
      2500, // entryPrice
      2400, // stopLoss
      50000, // availableCapital
      200000, // totalPortfolioValue
      10, // currentSectorExposure %
      2, // currentPositionCount
    );

    expect(size.finalQuantity).toBe(12);
    expect(Number.isInteger(size.finalQuantity)).toBe(true);
    expect(size.estimatedCapital).toBe(12 * 2500);
    expect(size.estimatedCosts).toBeGreaterThan(0);
    expect(size.rejectedReason).toBeNull();
  });

  it("rejects position sizing when stop loss is above entry price", () => {
    const size = calculatePositionSize(
      "INFY",
      1500,
      1600, // invalid stop above entry
      50000,
      200000,
      10,
      1,
    );

    expect(size.finalQuantity).toBe(0);
    expect(size.rejectedReason).toContain("Invalid stop loss");
  });

  it("rejects position sizing when available trading capital is zero", () => {
    const size = calculatePositionSize(
      "INFY",
      1500,
      1400,
      0, // zero capital
      200000,
      10,
      1,
    );

    expect(size.finalQuantity).toBe(0);
    expect(size.rejectedReason).toContain("No available capital");
  });

  it("rejects position sizing when maximum open position limit is reached", () => {
    const size = calculatePositionSize(
      "INFY",
      1500,
      1400,
      50000,
      200000,
      10,
      10, // 10 open positions (max allowed is 10)
    );

    expect(size.finalQuantity).toBe(0);
    expect(size.rejectedReason).toContain("Maximum open positions");
  });

  it("rejects position sizing when available capital cannot fund 1 whole share of the stock", () => {
    // Available capital ₹300 is less than entry price ₹400 (cannot buy 1 whole share)
    const size = calculatePositionSize(
      "ITC",
      400,
      380,
      300, // available capital ₹300 < entryPrice ₹400
      200000,
      5,
      1,
    );

    expect(size.finalQuantity).toBe(0);
    expect(size.rejectedReason).toContain("Insufficient capacity: capital_based constraint yields 0 shares");
  });


  it("permits position sizing for stocks trading under ₹500 without artificial floor when capital is sufficient for whole shares", () => {
    // Sub-500 stock: entry price ₹150, available capital ₹450 -> 3 shares @ 150 = ₹450
    const size = calculatePositionSize(
      "TRENT",
      150,
      140,
      450,
      200000,
      5,
      1,
    );

    expect(size.finalQuantity).toBe(3);
    expect(size.estimatedCapital).toBe(450);
    expect(size.rejectedReason).toBeNull();
  });

  it("caps additions to an already-held stock by remaining headroom under the 15% single-stock limit", () => {
    // Portfolio ₹200,000 -> 15% max = ₹30,000. Already holding 10% (₹20,000) -> ₹10,000 left -> 4 shares @ ₹2,500
    const partial = calculatePositionSize("ETERNAL", 2500, 2400, 50000, 200000, 10, 2, 10);
    expect(partial.finalQuantity).toBe(4);
    expect(partial.allocationPct).toBe(15);
    expect(partial.rejectedReason).toBeNull();

    // Already holding 25.7% (> 15% limit) -> rejected with 0 shares
    const overweight = calculatePositionSize("ETERNAL", 412.35, 394.09, 1732.55, 11123.28, 25.7, 3, 25.7);
    expect(overweight.finalQuantity).toBe(0);
    expect(overweight.rejectedReason).toContain("capital_based");
  });

  describe("checkTradeEligibility", () => {
    it("blocks trade when financial phase is CRISIS", () => {
      const size = calculatePositionSize("TCS", 3500, 3350, 50000, 200000, 5, 1);
      const eligibility = checkTradeEligibility({
        financialPhase: "CRISIS",
        marketRegime: "BULLISH",
        drawdownStatus: "NORMAL",
        dataQuality: "VALID",
        entryPrice: 3500,
        stopLoss: 3350,
        positionSize: size,
        riskRewardRatio: 2.0,
      });

      expect(eligibility.eligible).toBe(false);
      expect(eligibility.reasons.some((r) => r.includes("CRISIS"))).toBe(true);
    });

    it("blocks trade when portfolio drawdown status is HALTED", () => {
      const size = calculatePositionSize("TCS", 3500, 3350, 50000, 200000, 5, 1);
      const eligibility = checkTradeEligibility({
        financialPhase: "WEALTH_BUILDING",
        marketRegime: "BULLISH",
        drawdownStatus: "HALTED",
        dataQuality: "VALID",
        entryPrice: 3500,
        stopLoss: 3350,
        positionSize: size,
        riskRewardRatio: 2.0,
      });

      expect(eligibility.eligible).toBe(false);
      expect(eligibility.reasons.some((r) => r.includes("drawdown has reached halt"))).toBe(true);
    });

    it("blocks trade when market data quality is STALE", () => {
      const size = calculatePositionSize("TCS", 3500, 3350, 50000, 200000, 5, 1);
      const eligibility = checkTradeEligibility({
        financialPhase: "WEALTH_BUILDING",
        marketRegime: "BULLISH",
        drawdownStatus: "NORMAL",
        dataQuality: "STALE",
        entryPrice: 3500,
        stopLoss: 3350,
        positionSize: size,
        riskRewardRatio: 2.0,
      });

      expect(eligibility.eligible).toBe(false);
      expect(eligibility.reasons.some((r) => r.includes("data quality is STALE"))).toBe(true);
    });

    it("passes all checks when conditions are fully compliant", () => {
      const size = calculatePositionSize("TCS", 3500, 3350, 50000, 200000, 5, 1);
      const eligibility = checkTradeEligibility({
        financialPhase: "WEALTH_BUILDING",
        marketRegime: "BULLISH",
        drawdownStatus: "NORMAL",
        dataQuality: "VALID",
        entryPrice: 3500,
        stopLoss: 3350,
        positionSize: size,
        riskRewardRatio: 2.0,
      });

      expect(eligibility.eligible).toBe(true);
      expect(eligibility.reasons.length).toBe(0);
    });
  });
});

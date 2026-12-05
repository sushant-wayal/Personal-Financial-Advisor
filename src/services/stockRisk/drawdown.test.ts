import { describe, it, expect, beforeEach, vi } from "vitest";
import { calculateDrawdown } from "./index";
import { prisma } from "../../lib/prisma";

vi.mock("../../lib/prisma", () => ({
  prisma: {
    stock: {
      findMany: vi.fn(),
    },
    investmentSuggestion: {
      findFirst: vi.fn(),
    },
    stockRecommendationItem: {
      findMany: vi.fn(),
    },
    stockPortfolioRiskSnapshot: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  },
}));

describe("calculateDrawdown — Segregated Live Equity Drawdown", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.stockPortfolioRiskSnapshot.create).mockResolvedValue({} as never);
    vi.mocked(prisma.stockRecommendationItem.findMany).mockResolvedValue([]);
    vi.mocked(prisma.investmentSuggestion.findFirst).mockResolvedValue({
      totalStockInvestable: 1147,
      remainingStockBalance: 454,
      createdAt: new Date("2026-11-25T00:00:00Z"),
    } as never);
  });

  it("reports 0% drawdown after a profitable stock exit even if legacy snapshot had ₹1L paper peak", async () => {
    vi.mocked(prisma.stock.findMany).mockResolvedValue([]);
    vi.mocked(prisma.stockPortfolioRiskSnapshot.findFirst).mockResolvedValue({
      equityPeak: 100763.6,
      currentEquity: 100742.9,
      openPositionCount: 1,
    } as never);
    vi.mocked(prisma.stockRecommendationItem.findMany).mockResolvedValue([
      {
        id: "sell-eternal",
        symbol: "ETERNAL",
        type: "SELL",
        status: "SOLD",
        detail: JSON.stringify({
          averageCost: 343,
          executedPrice: 371.45,
          soldQuantity: 2,
          brokerage: 22.64,
        }),
      } as never,
    ]);

    const snapshot = await calculateDrawdown();

    expect(snapshot.drawdownPct).toBe(0);
    expect(snapshot.drawdownStatus).toBe("NORMAL");
    expect(snapshot.currentEquity).toBe(454); // Excludes ₹1,00,000 paper portfolio cash
    expect(snapshot.openPositionCount).toBe(0);
  });

  it("registers realized losses in the current cycle against the cycle stock pool", async () => {
    vi.mocked(prisma.stock.findMany).mockResolvedValue([]);
    vi.mocked(prisma.stockPortfolioRiskSnapshot.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.stockRecommendationItem.findMany).mockResolvedValue([
      {
        id: "sell-loss",
        symbol: "INFY",
        type: "SELL",
        status: "SOLD",
        detail: JSON.stringify({
          averageCost: 1500,
          executedPrice: 1450,
          soldQuantity: 2,
          brokerage: 20,
        }),
      } as never,
    ]);

    const snapshot = await calculateDrawdown();

    // Realized loss = -120 on 1,147 pool = 10.46% -> HALTED (>= 4.5%)
    expect(snapshot.drawdownPct).toBeGreaterThan(4.5);
    expect(snapshot.drawdownStatus).toBe("HALTED");
  });

  it("tracks peak-to-trough unrealized drawdown for open positions while ignoring legacy ₹1L peak", async () => {
    vi.mocked(prisma.investmentSuggestion.findFirst).mockResolvedValue({
      totalStockInvestable: 10000,
      remainingStockBalance: 5000,
      createdAt: new Date("2026-11-25T00:00:00Z"),
    } as never);
    vi.mocked(prisma.stock.findMany).mockResolvedValue([
      {
        id: "s1",
        symbol: "TCS",
        currentQuantity: 2,
        currentPrice: 2540,
        currentWorth: 5080,
        avgBuyPrice: 2500,
        investedAmount: 5000,
      } as never,
    ]);
    vi.mocked(prisma.stockPortfolioRiskSnapshot.findFirst).mockResolvedValue({
      equityPeak: 10500,
      currentEquity: 10500,
      openPositionCount: 1,
    } as never);

    const snapshot = await calculateDrawdown();

    // tradingBase = 10000, unrealizedPnl = +80 -> trackedEquity = 10080 vs peak 10500 -> 4.0%
    expect(snapshot.equityPeak).toBe(10500);
    expect(snapshot.drawdownPct).toBe(4);
    expect(snapshot.drawdownStatus).toBe("RESTRICTED");
  });

  it("re-anchors equity peak cleanly when position count changes", async () => {
    vi.mocked(prisma.investmentSuggestion.findFirst).mockResolvedValue({
      totalStockInvestable: 10000,
      remainingStockBalance: 2000,
      createdAt: new Date("2026-11-25T00:00:00Z"),
    } as never);
    vi.mocked(prisma.stock.findMany).mockResolvedValue([
      {
        id: "s1",
        symbol: "TCS",
        currentQuantity: 2,
        currentWorth: 5000,
        investedAmount: 5000,
      } as never,
      {
        id: "s2",
        symbol: "INFY",
        currentQuantity: 2,
        currentWorth: 3000,
        investedAmount: 3000,
      } as never,
    ]);
    vi.mocked(prisma.stockPortfolioRiskSnapshot.findFirst).mockResolvedValue({
      equityPeak: 10080,
      currentEquity: 10080,
      openPositionCount: 1,
    } as never);

    const snapshot = await calculateDrawdown();

    expect(snapshot.drawdownPct).toBe(0);
    expect(snapshot.drawdownStatus).toBe("NORMAL");
    expect(snapshot.equityPeak).toBe(10000);
  });
});

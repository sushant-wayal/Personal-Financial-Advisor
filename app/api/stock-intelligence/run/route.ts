import { NextRequest, NextResponse } from "next/server";
import { prisma } from "../../../../src/lib/prisma";
import { DATA_FRESHNESS_CONFIG } from "../../../../src/config/stockEngineDefaults";
import {
  generateDailyRecommendations,
  formatPersistedRun,
  getCrossSessionInvestedItems,
} from "../../../../src/services/stockRecommendations";
import { isStockTradingDay } from "../../../../src/services/marketData";

export async function POST(req: NextRequest) {
  try {
    let body: { symbols?: string[]; forceRerun?: boolean } = {};
    try {
      body = await req.json();
    } catch {
      // Default to empty body if no json passed
    }

    const liveStocks = await prisma.stock.findMany({
      where: { currentQuantity: { gt: 0 } },
    });

    const sessionDateStr = new Date().toLocaleDateString("en-CA", {
      timeZone: DATA_FRESHNESS_CONFIG.exchangeTimezone,
    });
    const sessionDateObj = new Date(sessionDateStr);

    const existingRun = await prisma.stockRecommendationRun.findUnique({
      where: { marketSessionDate: sessionDateObj },
      include: { items: true },
    });

    // Check whether today is a stock trading day (Monday-Friday and not an exchange holiday)
    const tradingDayCheck = isStockTradingDay(new Date());
    if (!tradingDayCheck.isTradingDay) {
      const latestRun = existingRun || await prisma.stockRecommendationRun.findFirst({
        orderBy: { marketSessionDate: "desc" },
        include: { items: true },
      });
      const extraInvestedItems = latestRun
        ? await getCrossSessionInvestedItems(latestRun.id)
        : undefined;

      return NextResponse.json({
        ok: true,
        message: `Stock exchange (NSE) is closed today (${tradingDayCheck.reason}). Daily recommendations only run on trading days.`,
        run: latestRun ? formatPersistedRun(latestRun, undefined, liveStocks, extraInvestedItems) : null,
        isMarketClosed: true,
        reason: tradingDayCheck.reason,
      });
    }

    const generated = await generateDailyRecommendations({
      symbols: body.symbols,
      forceRerun: body.forceRerun ?? true,
    });

    const persistedRun = await prisma.stockRecommendationRun.findUnique({
      where: { id: generated.id },
      include: { items: true },
    });
    const run = persistedRun
      ? formatPersistedRun(
          persistedRun,
          generated.capitalAllocation,
          liveStocks,
          await getCrossSessionInvestedItems(persistedRun.id),
        )
      : generated;

    return NextResponse.json({ ok: true, run });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Pipeline execution failed";
    console.error("[api/stock-intelligence/run] Execution error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

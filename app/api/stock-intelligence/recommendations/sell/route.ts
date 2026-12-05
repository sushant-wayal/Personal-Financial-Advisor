import { NextRequest, NextResponse } from "next/server";
import { executeStockSell } from "@/src/services/stockRecommendations";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const result = await executeStockSell({
      itemId: body.itemId ? String(body.itemId) : undefined,
      symbol: body.symbol ? String(body.symbol) : undefined,
      quantity: body.quantity != null ? Number(body.quantity) : undefined,
      executedPrice: body.executedPrice != null ? Number(body.executedPrice) : undefined,
      brokerage: body.brokerage != null ? Number(body.brokerage) : undefined,
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to record stock sale";
    const status = message.includes("required") || message.includes("Invalid") ? 400 : 500;
    console.error("[api/stock-intelligence/recommendations/sell] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}

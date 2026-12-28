import { describe, it, expect, vi, beforeEach } from "vitest";
import axios from "axios";
import { prisma } from "../../lib/prisma";
import {
  buildStockNotificationContent,
  dispatchDirectNotification,
  notifyMonthlySuggestionIfNew,
  notifyStockSignalsIfNew,
} from "./notifier";

vi.mock("axios", () => ({
  default: { post: vi.fn() },
}));

vi.mock("../../lib/prisma", () => ({
  prisma: {
    aIMemory: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

describe("proactiveIntelligence notifier", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.EXPO_PUSH_TOKEN;
    delete process.env.NOTIFICATION_WEBHOOK_URL;
  });

  it("formats BUY, SELL, and mixed stock notifications cleanly without '0 Swing Setups'", () => {
    const sellOnly = buildStockNotificationContent([], [{ symbol: "ETERNAL" }]);
    expect(sellOnly.title).toContain("Sell Alert: 1 Exit Signal");
    expect(sellOnly.body).toContain("ETERNAL");
    expect(sellOnly.title).not.toContain("0 Swing");

    const buyOnly = buildStockNotificationContent([{ symbol: "TCS", quantity: 2, entryPrice: 4000 }], []);
    expect(buyOnly.title).toContain("1 Swing Setup Ready");
    expect(buyOnly.body).toContain("TCS (2 sh @ ₹4000)");

    const mixed = buildStockNotificationContent([{ symbol: "TCS", quantity: 2, entryPrice: 4000 }], [{ symbol: "ETERNAL" }]);
    expect(mixed.title).toContain("1 Buy & 1 Sell");
    expect(mixed.body).toContain("TCS");
    expect(mixed.body).toContain("ETERNAL");
  });

  it("sends Android high-priority push to all unique tokens and removes DeviceNotRegistered tokens", async () => {
    vi.mocked(prisma.aIMemory.findMany).mockResolvedValue([
      { id: "t1", key: "expo_push_token", value: "ExponentPushToken[STALE]" },
      { id: "t2", key: "expo_push_token", value: "ExponentPushToken[VALID]" },
      { id: "t3", key: "expo_push_token", value: "ExponentPushToken[VALID]" },
    ] as any);

    vi.mocked(axios.post)
      .mockResolvedValueOnce({ data: { data: { status: "error", details: { error: "DeviceNotRegistered" } } } })
      .mockResolvedValueOnce({ data: { data: { status: "ok", id: "ticket-1" } } });

    const delivered = await dispatchDirectNotification({
      title: "Test",
      body: "Body",
      route: "/wealth?sub=stocks&tab=recs",
      categoryId: "STOCK_SIGNAL",
    });

    expect(delivered).toBe(true);
    expect(axios.post).toHaveBeenCalledTimes(2);
    expect(axios.post).toHaveBeenNthCalledWith(
      2,
      "https://exp.host/--/api/v2/push/send",
      expect.objectContaining({
        to: "ExponentPushToken[VALID]",
        channelId: "default",
        priority: "high",
        categoryId: "STOCK_SIGNAL",
        data: expect.objectContaining({
          route: "/wealth?sub=stocks&tab=recs",
          categoryId: "STOCK_SIGNAL",
        }),
      }),
      expect.any(Object),
    );
    expect(prisma.aIMemory.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["t1"] } } });
  });

  it("deduplicates stock notifications by sessionDate+signature and retries if delivery failed", async () => {
    vi.mocked(prisma.aIMemory.findFirst).mockResolvedValueOnce(null); // no prior sig
    vi.mocked(prisma.aIMemory.findMany).mockResolvedValueOnce([]); // no token => fails

    const failed = await notifyStockSignalsIfNew({
      sessionDate: "2026-12-04",
      recommendations: [{ type: "SELL", symbol: "ETERNAL" }],
    });
    expect(failed).toBe(false);
    expect(prisma.aIMemory.create).not.toHaveBeenCalled();

    // Now token exists => succeeds and persists signature
    vi.mocked(prisma.aIMemory.findFirst)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    vi.mocked(prisma.aIMemory.findMany).mockResolvedValueOnce([
      { id: "t1", key: "expo_push_token", value: "ExponentPushToken[VALID]" },
    ] as any);
    vi.mocked(axios.post).mockResolvedValueOnce({ data: { data: { status: "ok", id: "ok-1" } } });

    const sent = await notifyStockSignalsIfNew({
      sessionDate: "2026-12-04",
      recommendations: [{ type: "SELL", symbol: "ETERNAL" }],
    });
    expect(sent).toBe(true);
    expect(prisma.aIMemory.create).toHaveBeenCalledWith({
      data: { key: "last_notified_stock_signature", value: "2026-12-04|BUY:|SELL:ETERNAL" },
    });

    // Same signature later same day => suppressed
    vi.mocked(prisma.aIMemory.findFirst).mockResolvedValueOnce({
      id: "m1",
      key: "last_notified_stock_signature",
      value: "2026-12-04|BUY:|SELL:ETERNAL",
    } as any);
    const duplicate = await notifyStockSignalsIfNew({
      sessionDate: "2026-12-04",
      recommendations: [{ type: "SELL", symbol: "ETERNAL" }],
    });
    expect(duplicate).toBe(false);
  });

  it("skips CRISIS ₹0 monthly suggestions and deduplicates actionable ones by ID", async () => {
    const crisisSkipped = await notifyMonthlySuggestionIfNew({
      id: "sug-crisis",
      phase: "CRISIS",
      totalInvestable: 0,
      totalStockInvestable: 227,
    });
    expect(crisisSkipped).toBe(false);

    vi.mocked(prisma.aIMemory.findFirst).mockResolvedValueOnce({
      id: "m2",
      key: "last_notified_suggestion_id",
      value: "sug-123",
    } as any);
    const dupSkipped = await notifyMonthlySuggestionIfNew({
      id: "sug-123",
      phase: "EF_BUILDING",
      totalInvestable: 5000,
      totalStockInvestable: 1000,
    });
    expect(dupSkipped).toBe(false);
  });
});

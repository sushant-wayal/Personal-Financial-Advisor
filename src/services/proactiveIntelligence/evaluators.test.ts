import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "../../lib/prisma";
import {
  daysUntilDayOfMonth,
  evaluateRecurringAndSubscriptionAlerts,
  getPaidLookbackWindowDays,
  isSubscriptionCommitment,
  notifyIngestedTransactionIfNeeded,
} from "./evaluators";
import * as notifier from "./notifier";
import * as efBurnRate from "../efBurnRate";
import * as budgets from "../budgets";

vi.mock("../../lib/prisma", () => ({
  prisma: {
    subscription: { findMany: vi.fn() },
    transaction: { findMany: vi.fn().mockResolvedValue([]) },
    financialProfile: { findFirst: vi.fn() },
  },
}));

vi.mock("./notifier", () => ({
  dispatchDirectNotification: vi.fn().mockResolvedValue(true),
  getMemoryValue: vi.fn().mockResolvedValue(null),
  setMemoryValue: vi.fn().mockResolvedValue(undefined),
  notifyOnceByKey: vi.fn().mockResolvedValue(true),
}));

vi.mock("../efBurnRate", () => ({
  calculateEmergencyFundBurnRate: vi.fn().mockResolvedValue({ recurringItems: [] }),
}));

vi.mock("../budgets", () => ({
  getEnrichedBudgets: vi.fn().mockResolvedValue([]),
}));

describe("proactiveIntelligence evaluators", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.transaction.findMany).mockResolvedValue([] as any);
  });

  it("computes daysUntilDayOfMonth with month-end clamping", () => {
    // 2026-02-26 IST (non-leap year): day 31 clamps to Feb 28 -> 2 days away
    expect(daysUntilDayOfMonth(31, new Date("2026-02-26T06:00:00.000Z"))).toBe(2);
    // On due day itself -> 0
    expect(daysUntilDayOfMonth(28, new Date("2026-02-28T06:00:00.000Z"))).toBe(0);
    // Already passed -> wraps to next month (Mar 5 from Feb 28 = 5 days)
    expect(daysUntilDayOfMonth(5, new Date("2026-02-28T06:00:00.000Z"))).toBe(5);
  });

  it("classifies subscriptions vs non-subscription recurring commitments", () => {
    expect(isSubscriptionCommitment("Netflix", "Subscription")).toBe(true);
    expect(isSubscriptionCommitment("Spotify", null)).toBe(true);
    expect(isSubscriptionCommitment("Landlord", "Rent")).toBe(false);
    expect(isSubscriptionCommitment("House Maid", "Maid")).toBe(false);
    expect(isSubscriptionCommitment("Mom Transfer", "Family Support")).toBe(false);
    expect(isSubscriptionCommitment("BESCOM Electricity", null)).toBe(false);
    expect(isSubscriptionCommitment("LIC Premium", "Insurance")).toBe(false);
  });

  it("notifies subscriptions 3 days ahead but non-subscription recurring ONLY on the due date", async () => {
    const now = new Date("2026-12-10T06:00:00.000Z"); // 2026-12-10 IST
    vi.mocked(prisma.subscription.findMany).mockResolvedValue([
      {
        id: "sub-netflix",
        merchant: "Netflix",
        amount: 649,
        interval: "monthly",
        nextCharge: new Date("2026-12-13T06:00:00.000Z"), // T-3 days
        active: true,
      },
      {
        id: "sub-rent-future",
        merchant: "Rent Payment",
        amount: 22000,
        interval: "monthly",
        nextCharge: new Date("2026-12-13T06:00:00.000Z"), // T-3 days -> must NOT notify
        active: true,
      },
      {
        id: "sub-rent-today",
        merchant: "Maid Salary",
        amount: 5000,
        interval: "monthly",
        nextCharge: new Date("2026-12-10T06:00:00.000Z"), // T-0 today -> MUST notify
        active: true,
      },
    ] as any);
    vi.mocked(efBurnRate.calculateEmergencyFundBurnRate).mockResolvedValue({ recurringItems: [] } as any);

    const res = await evaluateRecurringAndSubscriptionAlerts(now);
    expect(res.sentCount).toBe(2);

    const calls = vi.mocked(notifier.notifyOnceByKey).mock.calls;
    const keys = calls.map((c) => c[0]);
    expect(keys).toContain("notif_sub_renew_sub-netflix");
    expect(keys).not.toContain("notif_rec_due_sub_sub-rent-future");
    expect(keys).toContain("notif_rec_due_sub_sub-rent-today");

    const netflixPayload = calls.find((c) => c[0] === "notif_sub_renew_sub-netflix")?.[2];
    expect(netflixPayload?.categoryId).toBe("SUBSCRIPTION_RENEWAL");
    expect(netflixPayload?.route).toBe("/transactions?sub=recurring");

    const maidPayload = calls.find((c) => c[0] === "notif_rec_due_sub_sub-rent-today")?.[2];
    expect(maidPayload?.categoryId).toBe("RECURRING_DUE");
    expect(maidPayload?.body).toContain("Pay ₹5,000 today");
    expect(maidPayload?.route).toBe("/transactions?sub=recurring");
  });

  it("dispatches LOW_CONFIDENCE_TX quick action and budget alert on gmail debit", async () => {
    vi.mocked(budgets.getEnrichedBudgets).mockResolvedValue([
      {
        categoryId: "cat-food",
        spent: 8500,
        totalLimit: 10000,
        available: 1500,
        category: { name: "Food" },
      },
    ] as any);

    await notifyIngestedTransactionIfNeeded({
      id: "tx-1",
      amount: 1200,
      merchant: "Corner Cafe",
      source: "gmail",
      type: "DEBIT",
      transactionType: "DEBIT",
      confidence: 0.4,
      categoryId: "cat-food",
      categoryName: "Food",
    });

    expect(notifier.notifyOnceByKey).toHaveBeenCalledWith(
      "notif_budget_80_cat-food",
      expect.any(String),
      expect.objectContaining({ route: "/transactions?sub=budgets" }),
    );
    expect(notifier.dispatchDirectNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: "LOW_CONFIDENCE_TX",
        route: "/transactions?sub=ledger&search=Corner%20Cafe",
      }),
    );
  });

  it("suppresses weekly recurring reminder when already paid earlier in the cycle (but ignores credits)", async () => {
    expect(getPaidLookbackWindowDays("weekly")).toBe(5);

    const now = new Date("2027-01-01T11:00:00.000Z"); // 2027-01-01 IST
    vi.mocked(prisma.subscription.findMany).mockResolvedValue([
      {
        id: "sub-weekly-paid",
        merchant: "Milkman Bills",
        amount: 350,
        interval: "weekly",
        nextCharge: new Date("2027-01-01T06:00:00.000Z"), // due today, but paid 2 days ago
        active: true,
      },
      {
        id: "sub-weekly-unpaid",
        merchant: "Water Bills",
        amount: 200,
        interval: "weekly",
        nextCharge: new Date("2027-01-01T06:00:00.000Z"), // due today, only refund seen
        active: true,
      },
    ] as any);
    vi.mocked(efBurnRate.calculateEmergencyFundBurnRate).mockResolvedValue({ recurringItems: [] } as any);
    vi.mocked(prisma.transaction.findMany).mockResolvedValue([
      {
        merchant: "milkman bills",
        timestamp: new Date("2026-12-30T06:00:00.000Z"), // 2 days ago
        type: "DEBIT",
        transactionType: "DEBIT",
      },
      {
        merchant: "Water Bills",
        timestamp: new Date("2026-12-31T06:00:00.000Z"), // refund must NOT suppress
        type: "REFUND",
        transactionType: "REFUND",
      },
    ] as any);

    const res = await evaluateRecurringAndSubscriptionAlerts(now);
    expect(res.sentCount).toBe(1);
    const keys = vi.mocked(notifier.notifyOnceByKey).mock.calls.map((c) => c[0]);
    expect(keys).not.toContain("notif_rec_due_sub_sub-weekly-paid");
    expect(keys).toContain("notif_rec_due_sub_sub-weekly-unpaid");
  });
});

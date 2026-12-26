import { describe, it, expect, vi, beforeEach } from "vitest";
import { predictMonthEndBalance } from "./prediction";
import { prisma } from "../lib/prisma";

vi.mock("../lib/prisma", () => ({
  prisma: {
    financialProfile: {
      findFirst: vi.fn(),
    },
    transaction: {
      findMany: vi.fn(),
      aggregate: vi.fn().mockResolvedValue({ _sum: { amount: 0 } }),
      count: vi.fn().mockResolvedValue(0),
    },
  },
}));

describe("prediction service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("predictMonthEndBalance", () => {
    it("projects only remaining days of spend when salary already landed", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 420000,
        monthlyIncome: 150000,
        monthlyExpenses: 120000,
      });

      // calculateAveragedMonthlyIncomeAndExpense() calls findMany first (90d),
      // then predictMonthEndBalance() calls findMany for current month-to-date.
      (prisma.transaction.findMany as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([
          { amount: 450000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 360000, type: "DEBIT", transactionType: "EXPENSE" },
        ])
        .mockResolvedValueOnce([
          { amount: 150000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
          { amount: 80000, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Food" } },
        ]);

      // Dec 26 of a 31-day month => 5 remaining days
      const result = await predictMonthEndBalance(new Date(2026, 11, 26));

      expect(result.monthlyIncome).toBe(150000);
      expect(result.monthlyExpense).toBe(120000);
      expect(result.remainingDays).toBe(5);
      expect(result.salaryAlreadyReceived).toBe(true);
      expect(result.expectedRemainingIncome).toBe(0);
      expect(result.expectedRemainingExpense).toBe(Math.round((120000 / 31) * 5));
      expect(result.currentBalance).toBe(420000 - Math.round((120000 / 31) * 5));
      expect(result.projection).toHaveLength(6);
      expect(result.projection[0].balance).toBe(result.currentBalance + 30000);
    });

    it("includes expected salary when salary has not landed yet this month", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 300000,
        monthlyIncome: 150000,
        monthlyExpenses: 120000,
      });

      (prisma.transaction.findMany as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([
          { amount: 450000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 360000, type: "DEBIT", transactionType: "EXPENSE" },
        ])
        .mockResolvedValueOnce([
          { amount: 50000, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Rent" } },
        ]);

      // Dec 20 => 11 remaining days, no salary yet
      const result = await predictMonthEndBalance(new Date(2026, 11, 20));

      expect(result.salaryAlreadyReceived).toBe(false);
      expect(result.expectedRemainingIncome).toBe(150000);
      expect(result.expectedRemainingExpense).toBe(Math.round((120000 / 31) * 11));
      expect(result.currentBalance).toBe(300000 + 150000 - Math.round((120000 / 31) * 11));
    });

    it("equals live balance on the last day of the month", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 420000,
        monthlyIncome: 150000,
        monthlyExpenses: 120000,
      });

      (prisma.transaction.findMany as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([
          { amount: 450000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 360000, type: "DEBIT", transactionType: "EXPENSE" },
        ])
        .mockResolvedValueOnce([
          { amount: 150000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
        ]);

      const result = await predictMonthEndBalance(new Date(2026, 11, 31));

      expect(result.remainingDays).toBe(0);
      expect(result.expectedRemainingIncome).toBe(0);
      expect(result.expectedRemainingExpense).toBe(0);
      expect(result.currentBalance).toBe(420000);
    });

    it("classifies income/expenses accurately when profile is missing and skips internal transfers", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      (prisma.transaction.findMany as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce([]) // 90d averages call
        .mockResolvedValueOnce([
          { amount: 1500, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Food" } },
        ]) // MTD call
        .mockResolvedValueOnce([
          { amount: 4000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
          { amount: 1500, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Food" } },
          { amount: 500, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Utilities" } },
          { amount: 10000, type: "DEBIT", transactionType: "SELF_TRANSFER", merchant: "Own account" },
        ]); // 30d fallback call

      const result = await predictMonthEndBalance(new Date(2026, 11, 20));

      expect(result.monthlyIncome).toBe(4000);
      expect(result.monthlyExpense).toBe(2000);
    });
  });
});

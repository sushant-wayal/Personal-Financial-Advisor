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
      findFirst: vi.fn().mockResolvedValue(null),
      aggregate: vi.fn().mockResolvedValue({ _sum: { amount: 0 } }),
      count: vi.fn().mockResolvedValue(0),
    },
    subscription: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    loanLiability: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    creditCardLiability: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    bnplLiability: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    borrowedLiability: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    rDAccount: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    fDAccount: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    receivableAsset: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    categoryBudget: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    aIMemory: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
  },
}));

describe("prediction service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (prisma.subscription.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.loanLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.creditCardLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.bnplLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.borrowedLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.rDAccount.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.fDAccount.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.receivableAsset.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.categoryBudget.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.aIMemory.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (prisma.aIMemory.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (prisma.transaction.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  });

  function mockBaseTransactions(opts: {
    avg90d: Array<Record<string, unknown>>;
    mtd: Array<Record<string, unknown>>;
    history?: Array<Record<string, unknown>>;
    fallback30d?: Array<Record<string, unknown>>;
    efTxs?: Array<Record<string, unknown>>;
  }) {
    const mock = prisma.transaction.findMany as ReturnType<typeof vi.fn>;
    mock.mockResolvedValueOnce(opts.avg90d); // 1. calculateAveragedMonthlyIncomeAndExpense()
    mock.mockResolvedValueOnce(opts.mtd); // 2. MTD transactions
    if (opts.fallback30d !== undefined) {
      mock.mockResolvedValueOnce(opts.fallback30d); // 3. 30d fallback when profile is missing
    }
    mock.mockResolvedValueOnce(opts.history ?? []); // 4. 185d history
    mock.mockResolvedValueOnce(opts.efTxs ?? []); // 5. calculateEmergencyFundBurnRate()
  }

  describe("predictMonthEndBalance", () => {
    it("projects only remaining days of spend when salary already landed and emits accurate IST month keys", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 420000,
        monthlyIncome: 150000,
        monthlyExpenses: 120000,
      });

      mockBaseTransactions({
        avg90d: [
          { amount: 450000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 360000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 150000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
          { amount: 80000, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Food" } },
        ],
      });

      // Dec 26, 2026 12:00 IST
      const result = await predictMonthEndBalance(new Date("2026-12-26T06:30:00.000Z"));

      expect(result.monthlyIncome).toBe(150000);
      expect(result.monthlyExpense).toBe(120000);
      expect(result.remainingDays).toBe(5);
      expect(result.salaryAlreadyReceived).toBe(true);
      expect(result.expectedRemainingIncome).toBe(0);
      expect(result.expectedRemainingExpense).toBe(Math.round((120000 / 31) * 5));
      expect(result.currentBalance).toBe(420000 - Math.round((120000 / 31) * 5));
      expect(result.projection).toHaveLength(6);
      expect(result.projection[0].month).toBe("2027-01");
      expect(result.projection[5].month).toBe("2027-06");
      expect(result.projection[0].balance).toBe(result.currentBalance + 30000);
    });

    it("includes expected salary when salary has not landed yet this month", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 300000,
        monthlyIncome: 150000,
        monthlyExpenses: 120000,
      });

      mockBaseTransactions({
        avg90d: [
          { amount: 450000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 360000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 50000, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Rent" } },
        ],
      });

      const result = await predictMonthEndBalance(new Date("2026-12-20T06:30:00.000Z"));

      expect(result.salaryAlreadyReceived).toBe(false);
      expect(result.expectedRemainingIncome).toBe(150000);
      expect(result.expectedRemainingExpense).toBe(Math.round((120000 / 31) * 11));
      expect(result.currentBalance).toBe(300000 + 150000 - Math.round((120000 / 31) * 11));
    });

    it("does not let a large refund falsely mark salary as already received", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 100000,
        monthlyIncome: 100000,
        monthlyExpenses: 60000,
      });

      mockBaseTransactions({
        avg90d: [
          { amount: 300000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 180000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 75000, type: "CREDIT", transactionType: "REFUND", category: { name: "Refund" } },
        ],
      });

      const result = await predictMonthEndBalance(new Date("2026-12-20T06:30:00.000Z"));

      expect(result.salaryAlreadyReceived).toBe(false);
      expect(result.expectedRemainingIncome).toBe(100000);
    });

    it("uses tagged salary history median and excludes overdue salary beyond 7-day grace window", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 50000,
        monthlyIncome: 120000,
        monthlyExpenses: 31000,
      });

      mockBaseTransactions({
        avg90d: [
          { amount: 300000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 93000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [],
        history: [
          { id: "s1", amount: 100000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" }, timestamp: "2026-09-02T06:00:00.000Z" },
          { id: "s2", amount: 180000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" }, timestamp: "2026-10-02T06:00:00.000Z" }, // bonus outlier
          { id: "s3", amount: 102000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" }, timestamp: "2026-11-02T06:00:00.000Z" },
        ],
      });

      // Dec 20 is 18 days past expected payday (day 2) -> overdue, excluded from forecast
      const overdue = await predictMonthEndBalance(new Date("2026-12-20T06:30:00.000Z"));
      expect(overdue.monthlyIncome).toBe(102000);
      expect(overdue.salaryInfo.status).toBe("overdue");
      expect(overdue.salaryInfo.expectedDay).toBe(2);
      expect(overdue.expectedRemainingIncome).toBe(0);

      // Dec 5 is 3 days past day 2 -> within 7-day grace window, included + widens range low
      mockBaseTransactions({
        avg90d: [
          { amount: 300000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 93000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [],
        history: [
          { id: "s1", amount: 100000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" }, timestamp: "2026-09-02T06:00:00.000Z" },
          { id: "s2", amount: 102000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" }, timestamp: "2026-11-02T06:00:00.000Z" },
        ],
      });

      const grace = await predictMonthEndBalance(new Date("2026-12-05T06:30:00.000Z"));
      expect(grace.salaryInfo.status).toBe("overdue");
      expect(grace.expectedRemainingIncome).toBe(101000);
      expect(grace.range.low).toBeLessThanOrEqual(grace.currentBalance - 101000);
    });

    it("accounts for unpaid loans (capped at outstanding), CC statement due, BNPL, borrowed, RD, and skips paid ones", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 200000,
        monthlyIncome: 100000,
        monthlyExpenses: 62000,
      });

      (prisma.loanLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "l1",
          loanType: "CAR",
          outstandingBalance: 8000, // final partial EMI (< 15000)
          emiAmount: 15000,
          emiDebitDate: 28,
          remainingEmiCount: 1,
          lastEmiDeductionDate: null,
        },
        {
          id: "l2",
          loanType: "HOME",
          outstandingBalance: 500000,
          emiAmount: 25000,
          emiDebitDate: 29,
          remainingEmiCount: 120,
          lastEmiDeductionDate: new Date("2026-12-05T06:00:00.000Z"), // already paid this month
        },
      ]);

      (prisma.creditCardLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "cc1",
          currentOutstanding: 45000,
          paymentDueDay: 29,
          lastStatementAmount: 30000,
          amountPaidSinceStatement: 10000, // 20000 still unpaid
        },
      ]);

      (prisma.bnplLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "b1",
          provider: "LazyPay",
          currentOutstanding: 5000,
          monthlyInstallment: 2500,
          paymentDueDay: 30,
          remainingInstallments: 2,
          lastPaymentDeductionDate: null,
        },
      ]);

      (prisma.borrowedLiability.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "br1",
          lenderName: "Friend",
          outstandingAmount: 4000,
          installmentAmount: 4000,
          repaymentFrequency: "ONE_TIME",
          nextRepaymentDate: new Date("2026-12-30T06:00:00.000Z"),
        },
      ]);

      (prisma.rDAccount.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "rd1",
          bankName: "HDFC",
          monthlyDepositAmount: 5000,
          rdDepositDay: 28,
          maturityDate: null,
        },
      ]);

      (prisma.receivableAsset.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "rec1",
          name: "Security Deposit",
          principalAmount: 30000,
          currentWorth: 30000,
          expectedReturnDate: new Date("2026-12-29T06:00:00.000Z"),
        },
      ]);

      mockBaseTransactions({
        avg90d: [
          { amount: 300000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 186000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 100000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
        ],
      });

      const result = await predictMonthEndBalance(new Date("2026-12-25T06:30:00.000Z"));

      // Car partial EMI 8000 + CC unpaid 20000 + BNPL 2500 + Borrowed 4000 + RD 5000 = 39500 (Home loan skipped!)
      expect(result.expectedRemainingScheduled).toBe(39500);
      expect(result.scheduledItems.map((i) => i.type).sort()).toEqual([
        "bnpl",
        "borrowed",
        "credit_card",
        "loan_emi",
        "rd_deposit",
      ]);
      // Receivable is surfaced separately and NOT added to conservative balance
      expect(result.pendingInflows).toHaveLength(1);
      expect(result.pendingInflows[0].amount).toBe(30000);
      expect(result.currentBalance).toBe(
        200000 - result.expectedRemainingScheduled - result.expectedRemainingVariable,
      );
    });

    it("includes multiple weekly subscription charges and skips monthly recurring already paid MTD", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 100000,
        monthlyIncome: 100000,
        monthlyExpenses: 31000,
      });

      (prisma.subscription.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: "sub-weekly",
          merchant: "Milk Basket",
          amount: 500,
          interval: "weekly",
          nextCharge: new Date("2026-12-22T06:00:00.000Z"),
          active: true,
        },
        {
          id: "sub-rent",
          merchant: "Landlord",
          amount: 20000,
          interval: "monthly",
          nextCharge: new Date("2026-12-28T06:00:00.000Z"),
          active: true,
        },
      ]);

      mockBaseTransactions({
        avg90d: [
          { amount: 300000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 93000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 100000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
          { amount: 20000, type: "DEBIT", transactionType: "EXPENSE", merchant: "Landlord", category: { name: "Rent" }, timestamp: "2026-12-03T06:00:00.000Z" },
        ],
      });

      // On Dec 20, weekly Milk Basket charges on Dec 22 and Dec 29 = 1000. Landlord already paid Dec 3 -> skipped.
      const result = await predictMonthEndBalance(new Date("2026-12-20T06:30:00.000Z"));
      expect(result.scheduledItems.filter((i) => i.label === "Milk Basket")).toHaveLength(2);
      expect(result.scheduledItems.filter((i) => i.label === "Landlord")).toHaveLength(0);
      expect(result.expectedRemainingScheduled).toBe(1000);
    });

    it("includes recurring SIP/investment debits excluded from EF burn rate", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 150000,
        monthlyIncome: 100000,
        monthlyExpenses: 40000,
      });

      const sipHistory = [
        { id: "inv1", amount: 10000, type: "DEBIT", transactionType: "EXPENSE", merchant: "Groww SIP", category: { name: "Investment" }, timestamp: "2026-10-28T06:00:00.000Z" },
        { id: "inv2", amount: 10000, type: "DEBIT", transactionType: "EXPENSE", merchant: "Groww SIP", category: { name: "Investment" }, timestamp: "2026-11-28T06:00:00.000Z" },
      ];

      mockBaseTransactions({
        avg90d: [
          { amount: 300000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 120000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 100000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
        ],
        history: sipHistory,
        efTxs: sipHistory,
      });

      const result = await predictMonthEndBalance(new Date("2026-12-20T06:30:00.000Z"));
      expect(result.scheduledItems).toEqual([
        {
          label: "Groww SIP",
          amount: 10000,
          dueDate: "2026-12-28",
          type: "investment",
          source: "detected",
        },
      ]);
      expect(result.expectedRemainingScheduled).toBe(10000);
    });

    it("equals live balance on the last day of the month", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({
        balance: 420000,
        monthlyIncome: 150000,
        monthlyExpenses: 120000,
      });

      mockBaseTransactions({
        avg90d: [
          { amount: 450000, type: "CREDIT", transactionType: "SALARY" },
          { amount: 360000, type: "DEBIT", transactionType: "EXPENSE" },
        ],
        mtd: [
          { amount: 150000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
        ],
      });

      const result = await predictMonthEndBalance(new Date("2026-12-31T06:30:00.000Z"));

      expect(result.remainingDays).toBe(0);
      expect(result.expectedRemainingIncome).toBe(0);
      expect(result.expectedRemainingExpense).toBe(0);
      expect(result.expectedRemainingScheduled).toBe(0);
      expect(result.expectedRemainingVariable).toBe(0);
      expect(result.currentBalance).toBe(420000);
    });

    it("classifies income/expenses accurately when profile is missing and skips internal transfers", async () => {
      (prisma.financialProfile.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      mockBaseTransactions({
        avg90d: [],
        mtd: [
          { amount: 1500, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Food" } },
        ],
        fallback30d: [
          { amount: 4000, type: "CREDIT", transactionType: "SALARY", category: { name: "Salary" } },
          { amount: 1500, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Food" } },
          { amount: 500, type: "DEBIT", transactionType: "EXPENSE", category: { name: "Utilities" } },
          { amount: 10000, type: "DEBIT", transactionType: "SELF_TRANSFER", merchant: "Own account" },
        ],
      });

      const result = await predictMonthEndBalance(new Date("2026-12-20T06:30:00.000Z"));

      expect(result.monthlyIncome).toBe(4000);
      expect(result.monthlyExpense).toBe(2000);
    });
  });
});

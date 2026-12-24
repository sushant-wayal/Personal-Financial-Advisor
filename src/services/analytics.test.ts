import { describe, it, expect, vi, beforeEach } from 'vitest';
import { calculateAveragedMonthlyIncomeAndExpense, spendingHeatmap } from './analytics';
import { prisma } from '../lib/prisma';

vi.mock('../lib/prisma', () => ({
  prisma: {
    transaction: {
      findMany: vi.fn(),
    },
  },
}));

describe('spendingHeatmap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('matches local date strings with local weekdays without UTC timezone offset shift', async () => {
    vi.mocked(prisma.transaction.findMany).mockResolvedValue([]);

    const result = await spendingHeatmap(7);
    expect(result).toHaveLength(7);

    for (const item of result) {
      const [y, m, d] = item.date.split('-').map(Number);
      const expectedDate = new Date(y, m - 1, d);
      expect(item.weekday).toBe(expectedDate.getDay());
    }
  });
});

describe('calculateAveragedMonthlyIncomeAndExpense', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles mixed-case types, avoids double counting, and skips internal transfers', async () => {
    vi.mocked(prisma.transaction.findMany).mockResolvedValue([
      { amount: 90000, type: 'CREDIT', transactionType: 'Salary' },
      { amount: 3000, type: 'DEBIT', transactionType: 'REFUND' },
      { amount: 15000, type: 'Debit', transactionType: 'Debit' },
      { amount: 25000, type: 'DEBIT', transactionType: 'BROKER DEPOSIT' },
      { amount: 12000, type: 'DEBIT', transactionType: 'CREDIT CARD DEPOSIT', merchant: 'CRED' },
      { amount: 18000, type: 'DEBIT', transactionType: 'TRANSFER', merchant: 'House Rent' },
      { amount: 9000, type: 'DEBIT', transactionType: 'TRANSFER', merchant: 'Self Transfer' },
      { amount: 10000, type: 'CREDIT', transactionType: 'TRANSFER' },
    ] as never);

    const avg = await calculateAveragedMonthlyIncomeAndExpense();
    expect(avg.monthlyIncome).toBe(31000);
    expect(avg.monthlyExpenses).toBe(11000);
  });
});

/**
 * proactiveIntelligence/evaluators.ts — Daily and real-time alert evaluators.
 *
 * Covers:
 * - Liabilities: Credit Card (T-3/T-1/due + statement + annual fee), Loan EMI (due day),
 *   BNPL (due day), Borrowed repayments (due day)
 * - Deposits & Receivables: FD/RD maturity (T-7), RD deposit day (due day), Receivables (T-3 / overdue)
 * - Recurring & Subscriptions:
 *     * Subscriptions: T-3..T-0 advance notice with Pause quick action
 *     * Non-subscription recurring commitments: ONLY on payment date itself ("Pay ₹X today...")
 * - Applied IPO lifecycle (allotment / listing / close day)
 * - Goals (50% / 100% milestones, deadline <= 14d, pace drift)
 * - Financial phase shifts & negative month-end projection
 * - Stock drawdown status changes & closed/stopped paper trades
 * - System health: Gmail watch expiry, stock data fetch / pipeline failures
 * - Real-time hooks: Budget 80%/100%, Gmail ingested tx (large debit / low confidence),
 *   depository sync confirmations, Gmail watch renewal failures
 *
 * All dedupe keys live in AIMemory (no new DB tables needed).
 */

import { prisma } from "../../lib/prisma";
import { getEnrichedBudgets } from "../budgets";
import { calculateEmergencyFundBurnRate } from "../efBurnRate";
import { getGoalOverview } from "../goals";
import { predictMonthEndBalance } from "../prediction";
import { intervalToDays, normalizeCommitmentKey, normalizeInterval, type RecurringInterval } from "../recurringCommitments";
import { dispatchDirectNotification, getMemoryValue, notifyOnceByKey, setMemoryValue } from "./notifier";

const IST_TIMEZONE = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;
const LARGE_TX_MIN_INR = 10_000;
const LOW_CONFIDENCE_THRESHOLD = 0.75;

const NON_SUBSCRIPTION_KEYWORDS = [
  "rent",
  "family support",
  "family",
  "maid",
  "househelp",
  "cook",
  "driver",
  "insurance",
  "lic",
  "education",
  "tuition",
  "school",
  "college",
  "bills",
  "bill",
  "utilities",
  "utility",
  "electricity",
  "water",
  "gas",
  "broadband",
  "wifi",
  "internet",
  "mobile",
  "recharge",
  "postpaid",
  "maintenance",
  "society",
  "loan",
  "emi",
  "sip",
  "ppf",
  "nps",
  "rd",
];

function formatInr(amount: number): string {
  return `₹${Math.round(Math.abs(amount)).toLocaleString("en-IN")}`;
}

export function getIstDateParts(date: Date = new Date()): {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  dateKey: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
} {
  const dateKey = date.toLocaleDateString("en-CA", { timeZone: IST_TIMEZONE });
  const [y, m, d] = dateKey.split("-").map(Number);
  return {
    year: y,
    month: m,
    day: d,
    dateKey,
    monthKey: `${y}-${String(m).padStart(2, "0")}`,
  };
}

function daysBetweenDateKeys(fromKey: string, toKey: string): number {
  const [fy, fm, fd] = fromKey.split("-").map(Number);
  const [ty, tm, td] = toKey.split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / DAY_MS);
}

/**
 * Days from today (IST) until the next occurrence of a monthly day (1-31),
 * clamped to the last day of each month (e.g., 31 -> 28/29 in Feb).
 * Returns 0 when today IS the payment day.
 */
export function daysUntilDayOfMonth(targetDay: number, now: Date = new Date()): number {
  const { year, month, day, dateKey } = getIstDateParts(now);
  const clamped = Math.max(1, Math.min(31, Math.floor(targetDay)));

  const lastDayThisMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const effectiveThisMonth = Math.min(clamped, lastDayThisMonth);
  if (day <= effectiveThisMonth) {
    const targetKey = `${year}-${String(month).padStart(2, "0")}-${String(effectiveThisMonth).padStart(2, "0")}`;
    return daysBetweenDateKeys(dateKey, targetKey);
  }

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const lastDayNextMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const effectiveNextMonth = Math.min(clamped, lastDayNextMonth);
  const nextTargetKey = `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(effectiveNextMonth).padStart(2, "0")}`;
  return daysBetweenDateKeys(dateKey, nextTargetKey);
}

export function daysUntilDate(target: Date | string, now: Date = new Date()): number {
  const targetDate = typeof target === "string" ? new Date(target) : target;
  if (Number.isNaN(targetDate.getTime())) return Number.POSITIVE_INFINITY;
  const fromKey = getIstDateParts(now).dateKey;
  const toKey = getIstDateParts(targetDate).dateKey;
  return daysBetweenDateKeys(fromKey, toKey);
}

/**
 * Distinguish true subscriptions (streaming/SaaS/app memberships that auto-renew)
 * from non-subscription recurring commitments (rent, maid, bills, family support, etc.).
 */
export function isSubscriptionCommitment(merchant: string, category?: string | null): boolean {
  const catLower = (category || "").trim().toLowerCase();
  if (catLower === "subscription" || catLower === "subscriptions") return true;
  if (NON_SUBSCRIPTION_KEYWORDS.some((kw) => catLower.includes(kw))) return false;
  const merchantLower = (merchant || "").trim().toLowerCase();
  if (NON_SUBSCRIPTION_KEYWORDS.some((kw) => merchantLower.includes(kw))) return false;
  return true;
}

export interface EvaluatorSummary {
  sentCount: number;
  categories: string[];
}

function recordSent(summary: EvaluatorSummary, category: string, sent: boolean) {
  if (sent) {
    summary.sentCount++;
    if (!summary.categories.includes(category)) {
      summary.categories.push(category);
    }
  }
}

export async function evaluateLiabilityDues(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { month, monthKey, dateKey } = getIstDateParts(now);

  // 1. Credit Cards (statement day + T-3/T-1/T-0 unpaid statement due)
  const cards = await prisma.creditCardLiability.findMany();
  for (const card of cards) {
    const stmtDays = daysUntilDayOfMonth(card.statementGenerationDay, now);
    if (stmtDays === 0) {
      const feeNote =
        card.annualFeeMonth === month && card.annualFee > 0
          ? ` Includes annual fee ${formatInr(card.annualFee)} + GST.`
          : "";
      const sent = await notifyOnceByKey(
        `notif_cc_stmt_${card.id}`,
        monthKey,
        {
          title: "💳 Credit Card Statement Generated",
          body: `Current balance ${formatInr(card.currentOutstanding)}. Due on day ${card.paymentDueDay}.${feeNote}`,
          route: "/wealth?sub=networth&filter=LIABILITIES",
          metadata: { entityType: "creditCardLiability", entityId: card.id },
        },
      );
      recordSent(summary, "credit_card", sent);
    }

    const unpaid = Math.max(0, card.lastStatementAmount - card.amountPaidSinceStatement);
    if (unpaid > 0) {
      const dueDays = daysUntilDayOfMonth(card.paymentDueDay, now);
      if (dueDays === 3 || dueDays === 1 || dueDays === 0) {
        const urgency = dueDays === 0 ? "today" : `in ${dueDays} day${dueDays > 1 ? "s" : ""}`;
        const sent = await notifyOnceByKey(
          `notif_cc_due_${card.id}`,
          `${monthKey}_d${dueDays}`,
          {
            title: dueDays === 0 ? "🚨 Credit Card Bill Due Today" : `💳 Credit Card Bill Due ${urgency}`,
            body: `Pay ${formatInr(unpaid)} ${urgency} to avoid late fees (${formatInr(card.latePaymentFee)}) and interest.`,
            route: "/wealth?sub=networth&filter=LIABILITIES",
            categoryId: "RECURRING_DUE",
            metadata: {
              actionType: "CREDIT_CARD_PAY",
              entityId: card.id,
              amount: Math.round(unpaid),
              cycleKey: monthKey,
            },
          },
        );
        recordSent(summary, "credit_card", sent);
      }
    }
  }

  // 2. Loan EMIs — notify ONLY on the payment date itself
  const loans = await prisma.loanLiability.findMany();
  for (const loan of loans) {
    if (loan.outstandingBalance <= 0 || loan.emiAmount <= 0) continue;
    const paidToday = await getMemoryValue(`notif_paid_loan_${loan.id}`);
    if (paidToday === monthKey) continue;
    if (daysUntilDayOfMonth(loan.emiDebitDate, now) === 0) {
      const sent = await notifyOnceByKey(
        `notif_loan_due_${loan.id}`,
        dateKey,
        {
          title: `🏦 Pay ${formatInr(loan.emiAmount)} Today — ${loan.loanType} Loan EMI`,
          body: `Pay ${formatInr(loan.emiAmount)} today as part of your recurring ${loan.loanType.toLowerCase()} loan commitment.`,
          route: "/wealth?sub=networth&filter=LIABILITIES",
          categoryId: "RECURRING_DUE",
          metadata: {
            actionType: "LOAN_EMI_PAID",
            entityId: loan.id,
            amount: Math.round(loan.emiAmount),
            cycleKey: monthKey,
          },
        },
      );
      recordSent(summary, "loan_emi", sent);
    }
  }

  // 3. BNPL — notify ONLY on the payment date itself
  const bnpls = await prisma.bnplLiability.findMany({ where: { isClosed: false } });
  for (const bnpl of bnpls) {
    const dueAmt = bnpl.monthlyInstallment > 0 ? bnpl.monthlyInstallment : bnpl.currentOutstanding;
    if (dueAmt <= 0 || bnpl.currentOutstanding <= 0) continue;
    const paidThisMonth = await getMemoryValue(`notif_paid_bnpl_${bnpl.id}`);
    if (paidThisMonth === monthKey) continue;
    if (daysUntilDayOfMonth(bnpl.paymentDueDay, now) === 0) {
      const sent = await notifyOnceByKey(
        `notif_bnpl_due_${bnpl.id}`,
        dateKey,
        {
          title: `🧾 Pay ${formatInr(dueAmt)} Today — ${bnpl.provider}`,
          body: `Pay ${formatInr(dueAmt)} today as part of your recurring BNPL payment.${bnpl.lateFee > 0 ? ` Late fee: ${formatInr(bnpl.lateFee)}.` : ""}`,
          route: "/wealth?sub=networth&filter=LIABILITIES",
          categoryId: "RECURRING_DUE",
          metadata: {
            actionType: "BNPL_PAID",
            entityId: bnpl.id,
            amount: Math.round(dueAmt),
            cycleKey: monthKey,
          },
        },
      );
      recordSent(summary, "bnpl", sent);
    }
  }

  // 4. Borrowed Repayments — notify ONLY on the payment date itself
  const borrowedList = await prisma.borrowedLiability.findMany({ where: { isClosed: false } });
  for (const item of borrowedList) {
    if (!item.nextRepaymentDate || item.outstandingAmount <= 0) continue;
    const paidKey = await getMemoryValue(`notif_paid_borrowed_${item.id}`);
    if (paidKey === dateKey) continue;
    if (daysUntilDate(item.nextRepaymentDate, now) === 0) {
      const dueAmt = item.installmentAmount && item.installmentAmount > 0 ? item.installmentAmount : item.outstandingAmount;
      const sent = await notifyOnceByKey(
        `notif_borrowed_due_${item.id}`,
        dateKey,
        {
          title: `🤝 Pay ${formatInr(dueAmt)} Today — ${item.lenderName}`,
          body: `Pay ${formatInr(dueAmt)} today as part of your recurring repayment to ${item.lenderName}.`,
          route: "/wealth?sub=networth&filter=LIABILITIES",
          categoryId: "RECURRING_DUE",
          metadata: {
            actionType: "BORROWED_PAID",
            entityId: item.id,
            amount: Math.round(dueAmt),
            cycleKey: dateKey,
          },
        },
      );
      recordSent(summary, "borrowed", sent);
    }
  }

  return summary;
}

export async function evaluateDepositAndReceivableAlerts(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { dateKey, monthKey } = getIstDateParts(now);

  // 1. Fixed Deposit maturity (T-7, T-1, T-0)
  const fds = await prisma.fDAccount.findMany({ where: { isMatured: false } });
  for (const fd of fds) {
    if (!fd.maturityDate) continue;
    const days = daysUntilDate(fd.maturityDate, now);
    if (days === 7 || days === 1 || days === 0) {
      const renewNote = fd.autoRenewal ? "Auto-renewal is ON." : "Auto-renewal is OFF — decide whether to reinvest.";
      const sent = await notifyOnceByKey(
        `notif_fd_mat_${fd.id}`,
        `${dateKey}_d${days}`,
        {
          title: days === 0 ? `🔒 FD Matures Today — ${fd.bankName}` : `🔒 FD Maturing in ${days}d — ${fd.bankName}`,
          body: `Estimated value ${formatInr(fd.currentWorth || fd.principalAmount)}. ${renewNote}`,
          route: "/wealth?sub=networth&filter=DEPOSITS",
          metadata: { entityType: "fDAccount", entityId: fd.id },
        },
      );
      recordSent(summary, "fd_maturity", sent);
    }
  }

  // 2. Recurring Deposit maturity (T-7, T-1, T-0) & deposit day (ONLY on payment day)
  const rds = await prisma.rDAccount.findMany({ where: { isMatured: false } });
  for (const rd of rds) {
    if (rd.maturityDate) {
      const days = daysUntilDate(rd.maturityDate, now);
      if (days === 7 || days === 1 || days === 0) {
        const sent = await notifyOnceByKey(
          `notif_rd_mat_${rd.id}`,
          `${dateKey}_d${days}`,
          {
            title: days === 0 ? `🏦 RD Matures Today — ${rd.bankName}` : `🏦 RD Maturing in ${days}d — ${rd.bankName}`,
            body: `Estimated value ${formatInr(rd.currentWorth || rd.currentTotalDeposits)}.`,
            route: "/wealth?sub=networth&filter=DEPOSITS",
            metadata: { entityType: "rDAccount", entityId: rd.id },
          },
        );
        recordSent(summary, "rd_maturity", sent);
      }
    }

    const paidKey = await getMemoryValue(`notif_paid_rd_${rd.id}`);
    if (paidKey !== monthKey && rd.monthlyDepositAmount > 0 && daysUntilDayOfMonth(rd.rdDepositDay, now) === 0) {
      const sent = await notifyOnceByKey(
        `notif_rd_due_${rd.id}`,
        dateKey,
        {
          title: `🏦 Pay ${formatInr(rd.monthlyDepositAmount)} Today — ${rd.bankName} RD`,
          body: `Pay ${formatInr(rd.monthlyDepositAmount)} today as part of your recurring RD deposit.`,
          route: "/wealth?sub=networth&filter=DEPOSITS",
          categoryId: "RECURRING_DUE",
          metadata: {
            actionType: "RD_DEPOSIT_PAID",
            entityId: rd.id,
            amount: Math.round(rd.monthlyDepositAmount),
            cycleKey: monthKey,
          },
        },
      );
      recordSent(summary, "rd_deposit", sent);
    }
  }

  // 3. Receivables due / overdue
  const receivables = await prisma.receivableAsset.findMany();
  for (const rec of receivables) {
    if (rec.principalAmount <= 0) continue;
    const settled = await getMemoryValue(`notif_recv_settled_${rec.id}`);
    if (settled === "settled") continue;

    if (rec.isOverdue) {
      const sent = await notifyOnceByKey(
        `notif_recv_overdue_${rec.id}`,
        monthKey,
        {
          title: `⏳ Overdue Receivable — ${rec.name}`,
          body: `${formatInr(rec.currentWorth || rec.principalAmount)} is overdue. Follow up or mark received.`,
          route: "/wealth?sub=networth&filter=DEPOSITS",
          categoryId: "RECEIVABLE_DUE",
          metadata: { actionType: "RECEIVABLE_RECEIVED", entityId: rec.id },
        },
      );
      recordSent(summary, "receivable", sent);
    } else if (rec.expectedReturnDate) {
      const days = daysUntilDate(rec.expectedReturnDate, now);
      if (days === 3 || days === 0) {
        const sent = await notifyOnceByKey(
          `notif_recv_due_${rec.id}`,
          `${dateKey}_d${days}`,
          {
            title: days === 0 ? `💸 Receivable Due Today — ${rec.name}` : `💸 Receivable Due in ${days}d — ${rec.name}`,
            body: `Expected return: ${formatInr(rec.currentWorth || rec.principalAmount)}.`,
            route: "/wealth?sub=networth&filter=DEPOSITS",
            categoryId: "RECEIVABLE_DUE",
            metadata: { actionType: "RECEIVABLE_RECEIVED", entityId: rec.id },
          },
        );
        recordSent(summary, "receivable", sent);
      }
    }
  }

  return summary;
}

const CREDIT_TX_TYPES = new Set(["CREDIT", "CREDITED", "SALARY", "INCOME", "BONUS", "REFUND"]);

/**
 * Window (in IST calendar days) during which a debit transaction suppresses
 * the upcoming/current reminder as "already paid for this cycle".
 * Example: weekly (7d) -> paid 0..5 days ago skips reminder; 7+ days ago notifies again.
 */
export function getPaidLookbackWindowDays(interval: RecurringInterval): number {
  const cadence = Math.round(intervalToDays(interval));
  return Math.max(1, Math.min(cadence - 2, Math.floor(cadence * 0.75)));
}

function isAlreadyPaidInCycle(
  latestPaidDate: Date | undefined,
  interval: RecurringInterval,
  now: Date,
): boolean {
  if (!latestPaidDate || Number.isNaN(latestPaidDate.getTime())) return false;
  const daysSincePaid = -daysUntilDate(latestPaidDate, now);
  return daysSincePaid >= 0 && daysSincePaid <= getPaidLookbackWindowDays(interval);
}

export async function evaluateRecurringAndSubscriptionAlerts(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { dateKey } = getIstDateParts(now);

  const subscriptions = await prisma.subscription.findMany({ where: { active: true } });
  const categoryByMerchantKey = new Map<string, string>();
  const latestPaidByMerchantKey = new Map<string, Date>();
  let detectedItems: Array<{
    id: string;
    merchant: string;
    merchantKey: string;
    category: string;
    interval: string;
    amount: number;
    lastSeen: string;
    source: string;
    subscriptionId?: string;
  }> = [];

  try {
    const burn = await calculateEmergencyFundBurnRate();
    detectedItems = burn.recurringItems;
    for (const item of burn.recurringItems) {
      categoryByMerchantKey.set(item.merchantKey, item.category);
      const lastSeenDate = new Date(item.lastSeen);
      if (!Number.isNaN(lastSeenDate.getTime())) {
        const prev = latestPaidByMerchantKey.get(item.merchantKey);
        if (!prev || lastSeenDate > prev) {
          latestPaidByMerchantKey.set(item.merchantKey, lastSeenDate);
        }
      }
    }
  } catch (err) {
    console.warn("[evaluators] EF burn rate unavailable for recurring classification:", err);
  }

  // Also check recent debit transactions directly so payments logged via Gmail/manual entry
  // immediately suppress reminders even when Subscription.nextCharge hasn't been advanced yet.
  const allIntervals = [
    ...subscriptions.map((s) => normalizeInterval(s.interval)),
    ...detectedItems.map((i) => normalizeInterval(i.interval)),
  ];
  const maxLookbackDays = allIntervals.reduce(
    (max, interval) => Math.max(max, getPaidLookbackWindowDays(interval)),
    0,
  );
  if (maxLookbackDays > 0 && typeof prisma.transaction?.findMany === "function") {
    try {
      const lookbackStart = new Date(now.getTime() - (maxLookbackDays + 1) * DAY_MS);
      const recentTxs = await prisma.transaction.findMany({
        where: { timestamp: { gte: lookbackStart, lte: now } },
        select: { merchant: true, timestamp: true, type: true, transactionType: true },
      });
      for (const tx of recentTxs) {
        const txKind = String(tx.transactionType || tx.type || "").trim().toUpperCase();
        if (CREDIT_TX_TYPES.has(txKind)) continue;
        const txKey = normalizeCommitmentKey(tx.merchant);
        if (!txKey || txKey === "unknown") continue;
        const txDate = new Date(tx.timestamp);
        if (Number.isNaN(txDate.getTime())) continue;
        const prev = latestPaidByMerchantKey.get(txKey);
        if (!prev || txDate > prev) {
          latestPaidByMerchantKey.set(txKey, txDate);
        }
      }
    } catch (err) {
      console.warn("[evaluators] Recent transaction check unavailable for recurring suppression:", err);
    }
  }

  const handledMerchantKeys = new Set<string>();

  // 1. Confirmed / persisted Subscription rows
  for (const sub of subscriptions) {
    const key = normalizeCommitmentKey(sub.merchant);
    handledMerchantKeys.add(key);
    if (!sub.nextCharge || sub.amount <= 0) continue;

    const interval = normalizeInterval(sub.interval);
    if (isAlreadyPaidInCycle(latestPaidByMerchantKey.get(key), interval, now)) {
      continue;
    }

    const category = categoryByMerchantKey.get(key) ?? null;
    const isSub = isSubscriptionCommitment(sub.merchant, category);
    const days = daysUntilDate(sub.nextCharge, now);

    if (isSub) {
      // Subscriptions get advance T-3..T-0 notice with Pause quick action
      if (days >= 0 && days <= 3) {
        const when = days === 0 ? "today" : `in ${days} day${days > 1 ? "s" : ""}`;
        const sent = await notifyOnceByKey(
          `notif_sub_renew_${sub.id}`,
          `${getIstDateParts(sub.nextCharge).dateKey}_d${days === 0 ? 0 : 3}`,
          {
            title: days === 0 ? `🔁 ${sub.merchant} Renews Today` : `🔁 ${sub.merchant} Renews ${when}`,
            body: `Subscription charge of ${formatInr(sub.amount)} (${interval}). Pause now if you no longer need it.`,
            route: "/transactions?sub=recurring",
            categoryId: "SUBSCRIPTION_RENEWAL",
            metadata: {
              actionType: "PAUSE_SUB",
              subscriptionId: sub.id,
              merchant: sub.merchant,
            },
          },
        );
        recordSent(summary, "subscription", sent);
      }
    } else if (days === 0) {
      // Non-subscription recurring payment: ONLY notify on the payment date itself
      const paidKey = await getMemoryValue(`notif_paid_rec_sub_${sub.id}`);
      if (paidKey === dateKey) continue;
      const sent = await notifyOnceByKey(
        `notif_rec_due_sub_${sub.id}`,
        dateKey,
        {
          title: `📌 Pay ${formatInr(sub.amount)} Today — ${sub.merchant}`,
          body: `Pay ${formatInr(sub.amount)} today as part of your recurring commitment.`,
          route: "/transactions?sub=recurring",
          categoryId: "RECURRING_DUE",
          metadata: {
            actionType: "RECURRING_PAID",
            subscriptionId: sub.id,
            merchant: sub.merchant,
            amount: Math.round(sub.amount),
            interval,
            cycleKey: dateKey,
          },
        },
      );
      recordSent(summary, "recurring_due", sent);
    }
  }

  // 2. Auto-detected / manual recurring commitments (not already in Subscription table)
  for (const item of detectedItems) {
    if (item.source === "confirmed" || handledMerchantKeys.has(item.merchantKey)) continue;
    const lastSeenDate = new Date(item.lastSeen);
    if (Number.isNaN(lastSeenDate.getTime()) || item.amount <= 0) continue;

    const interval = normalizeInterval(item.interval);
    if (isAlreadyPaidInCycle(latestPaidByMerchantKey.get(item.merchantKey), interval, now)) {
      continue;
    }

    const cadenceDays = Math.round(intervalToDays(interval));
    const nextDue = new Date(lastSeenDate.getTime() + cadenceDays * DAY_MS);
    const days = daysUntilDate(nextDue, now);
    const isSub = isSubscriptionCommitment(item.merchant, item.category);

    if (isSub && days >= 0 && days <= 3) {
      const when = days === 0 ? "today" : `in ${days} day${days > 1 ? "s" : ""}`;
      const sent = await notifyOnceByKey(
        `notif_sub_det_${item.merchantKey}`,
        `${getIstDateParts(nextDue).dateKey}_d${days === 0 ? 0 : 3}`,
        {
          title: days === 0 ? `🔁 ${item.merchant} Likely Renews Today` : `🔁 ${item.merchant} Likely Renews ${when}`,
          body: `Detected recurring subscription (~${formatInr(item.amount)}). Review it in Recurring.`,
          route: "/transactions?sub=recurring",
          metadata: { merchant: item.merchant },
        },
      );
      recordSent(summary, "subscription", sent);
    } else if (!isSub && days === 0) {
      // Non-subscription recurring commitment: ONLY notify on payment date itself
      const paidKey = await getMemoryValue(`notif_paid_rec_det_${item.merchantKey}`);
      if (paidKey === dateKey) continue;
      const sent = await notifyOnceByKey(
        `notif_rec_due_det_${item.merchantKey}`,
        dateKey,
        {
          title: `📌 Pay ${formatInr(item.amount)} Today — ${item.merchant}`,
          body: `Pay ${formatInr(item.amount)} today as part of your recurring commitment.`,
          route: "/transactions?sub=recurring",
          categoryId: "RECURRING_DUE",
          metadata: {
            actionType: "RECURRING_PAID",
            merchantKey: item.merchantKey,
            merchant: item.merchant,
            amount: Math.round(item.amount),
            cycleKey: dateKey,
          },
        },
      );
      recordSent(summary, "recurring_due", sent);
    }
  }

  return summary;
}

export async function evaluateAppliedIpoLifecycle(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { dateKey } = getIstDateParts(now);

  const apps = await prisma.ipoApplicationRecord.findMany({
    where: { status: { in: ["APPLIED", "ALLOTTED"] } },
    include: { ipo: true },
  });

  for (const app of apps) {
    const ipo = app.ipo;
    if (!ipo) continue;

    if (ipo.allotmentDate && daysUntilDate(ipo.allotmentDate, now) === 0 && app.status === "APPLIED") {
      const sent = await notifyOnceByKey(
        `notif_ipo_allot_${app.id}`,
        dateKey,
        {
          title: `📋 IPO Allotment Day — ${ipo.companyName}`,
          body: `Check allotment status for your ${app.lotsApplied} lot application (${ipo.symbol}).`,
          route: "/wealth?sub=ipos&tab=applied",
          metadata: { symbol: ipo.symbol, applicationId: app.id },
        },
      );
      recordSent(summary, "ipo_lifecycle", sent);
    }

    if (ipo.listingDate && daysUntilDate(ipo.listingDate, now) === 0) {
      const gainStr =
        typeof ipo.listingGainPct === "number"
          ? ` Listing move: ${ipo.listingGainPct >= 0 ? "+" : ""}${ipo.listingGainPct.toFixed(1)}%.`
          : "";
      const sent = await notifyOnceByKey(
        `notif_ipo_list_${app.id}`,
        dateKey,
        {
          title: `🔔 IPO Listing Day — ${ipo.companyName}`,
          body: `${ipo.symbol} lists today.${gainStr} Plan your exit or hold strategy.`,
          route: "/wealth?sub=ipos&tab=applied",
          metadata: { symbol: ipo.symbol, applicationId: app.id },
        },
      );
      recordSent(summary, "ipo_lifecycle", sent);
    }
  }

  // Last-day reminder for open IPOs not yet applied
  const appliedSymbols = new Set(apps.map((a) => a.symbol));
  const closingToday = await prisma.ipoListing.findMany({
    where: { status: "OPEN" },
  });
  for (const ipo of closingToday) {
    if (appliedSymbols.has(ipo.symbol)) continue;
    if (daysUntilDate(ipo.closeDate, now) === 0 && ipo.qibSub >= 3) {
      const sent = await notifyOnceByKey(
        `notif_ipo_close_${ipo.symbol}`,
        dateKey,
        {
          title: `⏰ Last Day to Apply — ${ipo.companyName}`,
          body: `${ipo.symbol} closes today (${ipo.qibSub}x QIB). Bid @ ₹${ipo.priceCap} cut-off if eligible.`,
          route: "/wealth?sub=ipos&tab=open",
          categoryId: "IPO_ALERT",
          metadata: { actionType: "MARK_IPO_APPLIED", symbol: ipo.symbol },
        },
      );
      recordSent(summary, "ipo_lifecycle", sent);
    }
  }

  return summary;
}

export async function evaluateGoalAlerts(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { dateKey, monthKey } = getIstDateParts(now);

  const overview = await getGoalOverview();
  const goals = overview.goals ?? [];

  for (const goal of goals) {
    const pct = Number(goal.progressPct ?? 0);
    if (pct >= 100) {
      const sent = await notifyOnceByKey(
        `notif_goal_done_${goal.id}`,
        "100",
        {
          title: `🎉 Goal Funded — ${goal.title}`,
          body: `You've reached 100% of your target (${goal.resultantTargetAmountLabel}).`,
          route: "/goals?sub=goals",
          metadata: { goalId: goal.id },
        },
      );
      recordSent(summary, "goal", sent);
      continue;
    }

    if (pct >= 50) {
      const sent = await notifyOnceByKey(
        `notif_goal_half_${goal.id}`,
        "50",
        {
          title: `🏁 Halfway There — ${goal.title}`,
          body: `${Math.round(pct)}% funded (${goal.currentAmountLabel} / ${goal.resultantTargetAmountLabel}).`,
          route: "/goals?sub=goals",
          metadata: { goalId: goal.id },
        },
      );
      recordSent(summary, "goal", sent);
    }

    if (goal.targetDate) {
      const daysLeft = daysUntilDate(goal.targetDate, now);
      if (daysLeft === 14 || daysLeft === 3 || daysLeft === 0) {
        const when = daysLeft === 0 ? "today" : `in ${daysLeft} day${daysLeft > 1 ? "s" : ""}`;
        const sent = await notifyOnceByKey(
          `notif_goal_due_${goal.id}`,
          `${dateKey}_d${daysLeft}`,
          {
            title: `🎯 Goal Deadline ${when} — ${goal.title}`,
            body: `Currently at ${Math.round(pct)}% (${goal.currentAmountLabel} of ${goal.resultantTargetAmountLabel}).`,
            route: "/goals?sub=goals",
            metadata: { goalId: goal.id },
          },
        );
        recordSent(summary, "goal", sent);
      }
    }

    if (goal.health === "Off Track") {
      const sent = await notifyOnceByKey(
        `notif_goal_pace_${goal.id}`,
        monthKey,
        {
          title: `📉 Goal Falling Behind — ${goal.title}`,
          body: `Needs ${goal.requiredMonthlyLabel}/mo to stay on pace (${Math.round(pct)}% funded).`,
          route: "/goals?sub=goals",
          metadata: { goalId: goal.id },
        },
      );
      recordSent(summary, "goal", sent);
    }
  }

  return summary;
}

export async function evaluatePhaseAndDeficitAlerts(
  currentPhase: string | null | undefined,
  now: Date = new Date(),
): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { monthKey } = getIstDateParts(now);

  // 1. Financial phase transition
  if (currentPhase) {
    const prevPhase = await getMemoryValue("last_notified_financial_phase");
    if (!prevPhase) {
      await setMemoryValue("last_notified_financial_phase", currentPhase);
    } else if (prevPhase !== currentPhase) {
      const sent = await dispatchDirectNotification({
        title: `🔄 Financial Phase Shifted: ${currentPhase.replace(/_/g, " ")}`,
        body: `Moved from ${prevPhase.replace(/_/g, " ")} to ${currentPhase.replace(/_/g, " ")}. Investment rates updated.`,
        route: "/goals?sub=ef",
        metadata: { previousPhase: prevPhase, currentPhase },
      });
      if (sent) {
        await setMemoryValue("last_notified_financial_phase", currentPhase);
      }
      recordSent(summary, "phase_shift", sent);
    }
  }

  // 2. Projected month-end deficit
  const prediction = await predictMonthEndBalance(now);
  if (prediction.currentBalance < 0) {
    const sent = await notifyOnceByKey(
      "notif_month_end_deficit",
      monthKey,
      {
        title: "⚠️ Projected Month-End Deficit",
        body: `At current pace, balance may dip to -${formatInr(prediction.currentBalance)} by month-end.`,
        route: "/goals?sub=ef",
        metadata: { projectedBalance: prediction.currentBalance },
      },
    );
    recordSent(summary, "deficit_warning", sent);
  }

  return summary;
}

export async function evaluateStockRiskAndPaperAlerts(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { dateKey } = getIstDateParts(now);

  // 1. Drawdown status transition
  const latestRisk = await prisma.stockPortfolioRiskSnapshot.findFirst({
    orderBy: { snapshotAt: "desc" },
  });
  if (latestRisk) {
    const prevStatus = await getMemoryValue("last_notified_drawdown_status");
    const status = latestRisk.drawdownStatus;
    if (status === "WARNING" || status === "RESTRICTED" || status === "HALTED") {
      if (prevStatus !== status) {
        const sent = await dispatchDirectNotification({
          title: `🛡️ Stock Drawdown ${status}`,
          body: `Portfolio drawdown hit ${latestRisk.drawdownPct.toFixed(1)}%. Check risk limits before new trades.`,
          route: "/wealth?sub=stocks&tab=risk",
          metadata: { drawdownStatus: status, drawdownPct: latestRisk.drawdownPct },
        });
        if (sent) {
          await setMemoryValue("last_notified_drawdown_status", status);
        }
        recordSent(summary, "stock_drawdown", sent);
      }
    } else if (prevStatus && prevStatus !== "NORMAL") {
      await setMemoryValue("last_notified_drawdown_status", "NORMAL");
    }
  }

  // 2. Paper trades stopped or closed today
  const startOfTodayUtc = new Date(`${dateKey}T00:00:00.000Z`);
  const closedToday = await prisma.stockPaperTrade.findMany({
    where: {
      status: { in: ["STOPPED", "CLOSED"] },
      exitDate: { gte: startOfTodayUtc },
    },
  });
  if (closedToday.length > 0) {
    const idsSig = closedToday.map((t) => `${t.id}:${t.status}`).sort().join(",");
    const details = closedToday
      .slice(0, 3)
      .map((t) => `${t.symbol} ${t.status === "STOPPED" ? "stopped" : "closed"} (${t.pnlPct >= 0 ? "+" : ""}${t.pnlPct.toFixed(1)}%)`)
      .join(", ");
    const sent = await notifyOnceByKey(
      "notif_paper_exits",
      `${dateKey}|${idsSig}`,
      {
        title: `🧪 Paper Trade Exit${closedToday.length > 1 ? "s" : ""} Triggered`,
        body: details,
        route: "/wealth?sub=stocks&tab=paper",
        metadata: { count: closedToday.length },
      },
    );
    recordSent(summary, "paper_trade", sent);
  }

  return summary;
}

export async function evaluateSystemHealthAlerts(now: Date = new Date()): Promise<EvaluatorSummary> {
  const summary: EvaluatorSummary = { sentCount: 0, categories: [] };
  const { dateKey } = getIstDateParts(now);

  // 1. Gmail watch expiring within 24h or expired
  const watch = await prisma.gmailWatch.findFirst({ orderBy: { updatedAt: "desc" } });
  if (watch) {
    const msLeft = new Date(watch.expiration).getTime() - now.getTime();
    if (Number.isNaN(msLeft) || msLeft <= DAY_MS) {
      const expired = Number.isNaN(msLeft) || msLeft <= 0;
      const sent = await notifyOnceByKey(
        "notif_gmail_watch_expiry",
        `${dateKey}_${expired ? "exp" : "soon"}`,
        {
          title: expired ? "🚨 Gmail Auto-Sync Expired" : "⚠️ Gmail Auto-Sync Expiring Soon",
          body: expired
            ? `Gmail watch for ${watch.email} expired. Renew now to resume automatic transaction syncing.`
            : `Gmail watch for ${watch.email} expires within 24h. Tap Renew to extend.`,
          route: "/settings-senders",
          categoryId: "GMAIL_WATCH",
          metadata: { actionType: "RENEW_WATCH", email: watch.email },
        },
      );
      recordSent(summary, "system_health", sent);
    }
  }

  // 2. Stock data fetch failure or FAILED recommendation run
  const latestFetch = await prisma.stockDataFetchLog.findFirst({ orderBy: { fetchedAt: "desc" } });
  if (latestFetch && latestFetch.failureCount > 0 && latestFetch.successCount === 0) {
    const sent = await notifyOnceByKey(
      "notif_stock_fetch_fail",
      `${dateKey}_${latestFetch.provider}`,
      {
        title: "⚠️ Market Data Sync Failed",
        body: `${latestFetch.provider} failed for all ${latestFetch.failureCount} symbols. Check Stock Intelligence.`,
        route: "/wealth?sub=stocks&tab=risk",
        metadata: { provider: latestFetch.provider },
      },
    );
    recordSent(summary, "system_health", sent);
  }

  const latestRun = await prisma.stockRecommendationRun.findFirst({ orderBy: { marketSessionDate: "desc" } });
  if (latestRun && latestRun.status === "FAILED") {
    const runDateKey = latestRun.marketSessionDate.toISOString().slice(0, 10);
    const sent = await notifyOnceByKey(
      "notif_stock_run_fail",
      runDateKey,
      {
        title: "⚠️ Stock Pipeline Run Failed",
        body: `Daily recommendation run for ${runDateKey} ended with status FAILED.`,
        route: "/wealth?sub=stocks&tab=risk",
        metadata: { sessionDate: runDateKey },
      },
    );
    recordSent(summary, "system_health", sent);
  }

  return summary;
}

/**
 * Run all daily proactive evaluators safely (isolated try/catch per domain).
 */
export async function runAllDailyEvaluators(options?: {
  financialPhase?: string | null;
  now?: Date;
}): Promise<EvaluatorSummary> {
  const now = options?.now ?? new Date();
  const total: EvaluatorSummary = { sentCount: 0, categories: [] };

  const tasks: Array<{ name: string; fn: () => Promise<EvaluatorSummary> }> = [
    { name: "liabilities", fn: () => evaluateLiabilityDues(now) },
    { name: "deposits_receivables", fn: () => evaluateDepositAndReceivableAlerts(now) },
    { name: "recurring_subscriptions", fn: () => evaluateRecurringAndSubscriptionAlerts(now) },
    { name: "ipo_lifecycle", fn: () => evaluateAppliedIpoLifecycle(now) },
    { name: "goals", fn: () => evaluateGoalAlerts(now) },
    { name: "phase_deficit", fn: () => evaluatePhaseAndDeficitAlerts(options?.financialPhase, now) },
    { name: "stock_risk_paper", fn: () => evaluateStockRiskAndPaperAlerts(now) },
    { name: "system_health", fn: () => evaluateSystemHealthAlerts(now) },
  ];

  for (const task of tasks) {
    try {
      const res = await task.fn();
      total.sentCount += res.sentCount;
      for (const cat of res.categories) {
        if (!total.categories.includes(cat)) total.categories.push(cat);
      }
    } catch (err) {
      console.warn(`[evaluators] ${task.name} evaluation notice:`, err);
    }
  }

  return total;
}

// ─── Real-Time Event Hooks ────────────────────────────────────────────────────

export async function notifyBudgetThresholdsIfCrossed(categoryId?: string | null): Promise<boolean> {
  if (!categoryId) return false;
  const budgets = await getEnrichedBudgets();
  const match = budgets.find((b) => b.categoryId === categoryId);
  if (!match || match.totalLimit <= 0) return false;

  const pct = (match.spent / match.totalLimit) * 100;
  const { monthKey } = getIstDateParts();
  const catName = match.category?.name || "Category";

  if (pct >= 100) {
    return notifyOnceByKey(
      `notif_budget_100_${categoryId}`,
      monthKey,
      {
        title: `🚨 Budget Exceeded — ${catName}`,
        body: `Spent ${formatInr(match.spent)} of ${formatInr(match.totalLimit)} (${Math.round(pct)}%) this month.`,
        route: "/transactions?sub=budgets",
        metadata: { categoryId, categoryName: catName, pct: Math.round(pct) },
      },
    );
  }

  if (pct >= 80) {
    return notifyOnceByKey(
      `notif_budget_80_${categoryId}`,
      monthKey,
      {
        title: `⚠️ 80% Budget Used — ${catName}`,
        body: `Spent ${formatInr(match.spent)} of ${formatInr(match.totalLimit)} (${Math.round(pct)}%). ${formatInr(match.available)} left.`,
        route: "/transactions?sub=budgets",
        metadata: { categoryId, categoryName: catName, pct: Math.round(pct) },
      },
    );
  }

  return false;
}

export async function notifyIngestedTransactionIfNeeded(tx: {
  id: string;
  amount: number;
  merchant: string;
  source?: string | null;
  type?: string | null;
  transactionType?: string | null;
  confidence?: number | null;
  categoryId?: string | null;
  categoryName?: string | null;
}): Promise<boolean> {
  let delivered = false;
  const txKind = (tx.transactionType || tx.type || "").toUpperCase();
  const isCredit = ["CREDIT", "SALARY", "REFUND", "INCOME", "BONUS"].includes(txKind);
  const absAmt = Math.abs(tx.amount || 0);

  // Check budgets for any debit (manual or gmail)
  if (!isCredit && tx.categoryId) {
    try {
      const budgetSent = await notifyBudgetThresholdsIfCrossed(tx.categoryId);
      if (budgetSent) delivered = true;
    } catch (err) {
      console.warn("[evaluators] Budget threshold check notice:", err);
    }
  }

  // Only push per-transaction alerts for auto-ingested Gmail emails (avoid buzzing on manual entries)
  if (tx.source !== "gmail") return delivered;

  const merchantQuery = encodeURIComponent(tx.merchant || "");
  const txRoute = `/transactions?sub=ledger&search=${merchantQuery}`;
  const confidence = typeof tx.confidence === "number" ? tx.confidence : 1;

  if (confidence < LOW_CONFIDENCE_THRESHOLD) {
    const sent = await dispatchDirectNotification({
      title: `🏷️ Verify Category — ${tx.merchant}`,
      body: `${formatInr(absAmt)} auto-tagged as "${tx.categoryName || "Miscellaneous"}" (low confidence).`,
      route: txRoute,
      categoryId: "LOW_CONFIDENCE_TX",
      metadata: {
        actionType: "APPROVE_TX",
        transactionId: tx.id,
        categoryName: tx.categoryName || "Miscellaneous",
      },
    });
    if (sent) delivered = true;
    return delivered;
  }

  if (!isCredit && absAmt >= LARGE_TX_MIN_INR) {
    const profile = await prisma.financialProfile.findFirst({ select: { monthlyIncome: true } });
    const dynamicThreshold = Math.max(LARGE_TX_MIN_INR, (profile?.monthlyIncome ?? 0) * 0.1);
    if (absAmt >= dynamicThreshold) {
      const sent = await dispatchDirectNotification({
        title: `💸 Large Debit Detected — ${formatInr(absAmt)}`,
        body: `Auto-synced from Gmail: ${tx.merchant}${tx.categoryName ? ` (${tx.categoryName})` : ""}.`,
        route: txRoute,
        metadata: { transactionId: tx.id, amount: absAmt },
      });
      if (sent) delivered = true;
    }
  }

  return delivered;
}

export async function notifyDepositorySync(params: {
  kind: "STOCK" | "MUTUAL_FUND";
  items: Array<{ label: string; action: string; units: number }>;
}): Promise<boolean> {
  if (params.items.length === 0) return false;
  const label = params.kind === "STOCK" ? "Stock" : "Mutual Fund";
  const preview = params.items
    .slice(0, 3)
    .map((i) => `${i.label} (${i.action} ${i.units})`)
    .join(", ");
  return dispatchDirectNotification({
    title: `📈 ${label} Holdings Synced`,
    body: `${preview}${params.items.length > 3 ? ` +${params.items.length - 3} more` : ""}.`,
    route: "/wealth?sub=networth&filter=INVESTMENTS",
    metadata: { kind: params.kind, count: params.items.length },
  });
}

export async function notifyGmailWatchRenewalFailure(errorMessage: string): Promise<boolean> {
  const { dateKey } = getIstDateParts();
  return notifyOnceByKey(
    "notif_gmail_watch_fail",
    dateKey,
    {
      title: "🚨 Gmail Watch Renewal Failed",
      body: `Auto-sync may pause: ${errorMessage.slice(0, 120)}`,
      route: "/settings-senders",
      categoryId: "GMAIL_WATCH",
      metadata: { actionType: "RENEW_WATCH" },
    },
  );
}

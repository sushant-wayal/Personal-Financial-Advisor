import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/src/lib/prisma";
import { teachMerchantCategory } from "@/src/services/categorizer";
import { ensureActiveGmailWatch } from "@/src/services/gmail-watch.service";
import { setMemoryValue } from "@/src/services/proactiveIntelligence/notifier";
import { getIstDateParts } from "@/src/services/proactiveIntelligence/evaluators";
import { intervalToDays, normalizeInterval } from "@/src/services/recurringCommitments";

type NotificationActionBody = {
  action?: string;
  actionType?: string;
  subscriptionId?: string;
  entityId?: string;
  merchantKey?: string;
  merchant?: string;
  amount?: number;
  interval?: string;
  cycleKey?: string;
  sessionDate?: string;
  symbols?: string[];
  symbol?: string;
  transactionId?: string;
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as NotificationActionBody;
    const action = String(body.action || "").trim().toUpperCase();
    const { dateKey, monthKey } = getIstDateParts();

    if (!action) {
      return NextResponse.json({ ok: false, error: "action is required" }, { status: 400 });
    }

    // 1. Pause a subscription directly from renewal notification
    if (action === "PAUSE_SUB") {
      if (!body.subscriptionId) {
        return NextResponse.json({ ok: false, error: "subscriptionId is required" }, { status: 400 });
      }
      const updated = await prisma.subscription.update({
        where: { id: body.subscriptionId },
        data: { active: false },
      });
      return NextResponse.json({ ok: true, message: `Paused ${updated.merchant}.`, subscription: updated });
    }

    // 2. Mark a recurring payment / liability / RD deposit paid
    if (action === "MARK_PAID") {
      const actionType = String(body.actionType || "").trim().toUpperCase();
      const cycleKey = body.cycleKey || monthKey;

      if (actionType === "CREDIT_CARD_PAY" && body.entityId) {
        const card = await prisma.creditCardLiability.findUnique({ where: { id: body.entityId } });
        if (!card) return NextResponse.json({ ok: false, error: "Credit card not found" }, { status: 404 });
        const unpaid = Math.max(0, card.lastStatementAmount - card.amountPaidSinceStatement);
        const payAmt = body.amount && body.amount > 0 ? Math.min(body.amount, Math.max(unpaid, card.currentOutstanding)) : unpaid;
        if (payAmt > 0) {
          await prisma.creditCardLiability.update({
            where: { id: card.id },
            data: {
              currentOutstanding: Math.max(0, card.currentOutstanding - payAmt),
              amountPaidSinceStatement: card.amountPaidSinceStatement + payAmt,
            },
          });
        }
        return NextResponse.json({ ok: true, message: `Marked ₹${Math.round(payAmt).toLocaleString("en-IN")} credit card bill paid.` });
      }

      if (actionType === "LOAN_EMI_PAID" && body.entityId) {
        const loan = await prisma.loanLiability.findUnique({ where: { id: body.entityId } });
        if (!loan) return NextResponse.json({ ok: false, error: "Loan not found" }, { status: 404 });
        const existingPaid = await prisma.aIMemory.findFirst({ where: { key: `notif_paid_loan_${loan.id}` }, orderBy: { updatedAt: "desc" } });
        if (existingPaid?.value === cycleKey) {
          return NextResponse.json({ ok: true, alreadyHandled: true, message: `${loan.loanType} EMI already marked paid for this cycle.` });
        }
        const payAmt = body.amount && body.amount > 0 ? body.amount : loan.emiAmount;
        await prisma.loanLiability.update({
          where: { id: loan.id },
          data: {
            outstandingBalance: Math.max(0, loan.outstandingBalance - payAmt),
            remainingEmiCount: loan.remainingEmiCount != null ? Math.max(0, loan.remainingEmiCount - 1) : undefined,
            lastEmiDeductionDate: new Date(),
          },
        });
        await setMemoryValue(`notif_paid_loan_${loan.id}`, cycleKey);
        return NextResponse.json({ ok: true, message: `Marked ${loan.loanType} Loan EMI paid.` });
      }

      if (actionType === "BNPL_PAID" && body.entityId) {
        const bnpl = await prisma.bnplLiability.findUnique({ where: { id: body.entityId } });
        if (!bnpl) return NextResponse.json({ ok: false, error: "BNPL record not found" }, { status: 404 });
        const existingPaid = await prisma.aIMemory.findFirst({ where: { key: `notif_paid_bnpl_${bnpl.id}` }, orderBy: { updatedAt: "desc" } });
        if (existingPaid?.value === cycleKey) {
          return NextResponse.json({ ok: true, alreadyHandled: true, message: `${bnpl.provider} already marked paid for this cycle.` });
        }
        const payAmt = body.amount && body.amount > 0 ? body.amount : (bnpl.monthlyInstallment || bnpl.currentOutstanding);
        const nextOutstanding = Math.max(0, bnpl.currentOutstanding - payAmt);
        const nextRemaining = bnpl.remainingInstallments != null ? Math.max(0, bnpl.remainingInstallments - 1) : null;
        await prisma.bnplLiability.update({
          where: { id: bnpl.id },
          data: {
            currentOutstanding: nextOutstanding,
            remainingInstallments: nextRemaining ?? undefined,
            isClosed: nextOutstanding <= 0 || nextRemaining === 0,
            lastPaymentDeductionDate: new Date(),
          },
        });
        await setMemoryValue(`notif_paid_bnpl_${bnpl.id}`, cycleKey);
        return NextResponse.json({ ok: true, message: `Marked ${bnpl.provider} payment paid.` });
      }

      if (actionType === "BORROWED_PAID" && body.entityId) {
        const item = await prisma.borrowedLiability.findUnique({ where: { id: body.entityId } });
        if (!item) return NextResponse.json({ ok: false, error: "Borrowed liability not found" }, { status: 404 });
        const payAmt = body.amount && body.amount > 0 ? body.amount : (item.installmentAmount || item.outstandingAmount);
        const nextOutstanding = Math.max(0, item.outstandingAmount - payAmt);
        const nextDate = item.nextRepaymentDate && item.repaymentFrequency !== "ONE_TIME"
          ? new Date(new Date(item.nextRepaymentDate).getTime() + (item.repaymentFrequency === "QUARTERLY" ? 91 : 30) * 86400000)
          : null;
        await prisma.borrowedLiability.update({
          where: { id: item.id },
          data: {
            outstandingAmount: nextOutstanding,
            isClosed: nextOutstanding <= 0 || item.repaymentFrequency === "ONE_TIME",
            nextRepaymentDate: nextOutstanding > 0 ? nextDate : null,
          },
        });
        await setMemoryValue(`notif_paid_borrowed_${item.id}`, dateKey);
        return NextResponse.json({ ok: true, message: `Marked repayment to ${item.lenderName} paid.` });
      }

      if (actionType === "RD_DEPOSIT_PAID" && body.entityId) {
        const rd = await prisma.rDAccount.findUnique({ where: { id: body.entityId } });
        if (!rd) return NextResponse.json({ ok: false, error: "RD account not found" }, { status: 404 });
        const existingPaid = await prisma.aIMemory.findFirst({ where: { key: `notif_paid_rd_${rd.id}` }, orderBy: { updatedAt: "desc" } });
        if (existingPaid?.value === cycleKey) {
          return NextResponse.json({ ok: true, alreadyHandled: true, message: `${rd.bankName} RD deposit already marked paid.` });
        }
        const depositAmt = body.amount && body.amount > 0 ? body.amount : rd.monthlyDepositAmount;
        await prisma.rDAccount.update({
          where: { id: rd.id },
          data: {
            currentTotalDeposits: rd.currentTotalDeposits + depositAmt,
            currentWorth: Math.max(rd.currentWorth, rd.currentTotalDeposits + depositAmt),
          },
        });
        await setMemoryValue(`notif_paid_rd_${rd.id}`, cycleKey);
        return NextResponse.json({ ok: true, message: `Marked ${rd.bankName} RD deposit paid.` });
      }

      if (actionType === "RECURRING_PAID") {
        if (body.subscriptionId) {
          const sub = await prisma.subscription.findUnique({ where: { id: body.subscriptionId } });
          if (sub) {
            const cadenceDays = Math.round(intervalToDays(normalizeInterval(sub.interval)));
            const base = sub.nextCharge ? new Date(sub.nextCharge) : new Date();
            const nextCharge = new Date(base.getTime() + cadenceDays * 86400000);
            await prisma.subscription.update({
              where: { id: sub.id },
              data: { nextCharge },
            });
          }
          await setMemoryValue(`notif_paid_rec_sub_${body.subscriptionId}`, dateKey);
          return NextResponse.json({ ok: true, message: `Marked ${body.merchant || "recurring payment"} paid for today.` });
        }
        if (body.merchantKey) {
          await setMemoryValue(`notif_paid_rec_det_${body.merchantKey}`, dateKey);
          return NextResponse.json({ ok: true, message: `Marked ${body.merchant || "recurring payment"} paid for today.` });
        }
      }

      return NextResponse.json({ ok: false, error: "Unsupported MARK_PAID target" }, { status: 400 });
    }

    // 3. Mark a receivable settled / received
    if (action === "MARK_RECEIVED") {
      if (!body.entityId) {
        return NextResponse.json({ ok: false, error: "entityId is required" }, { status: 400 });
      }
      const rec = await prisma.receivableAsset.findUnique({ where: { id: body.entityId } });
      if (!rec) return NextResponse.json({ ok: false, error: "Receivable not found" }, { status: 404 });
      await prisma.receivableAsset.update({
        where: { id: rec.id },
        data: { isOverdue: false, expectedReturnDate: null },
      });
      await setMemoryValue(`notif_recv_settled_${rec.id}`, "settled");
      return NextResponse.json({ ok: true, message: `Marked receivable "${rec.name}" as received.` });
    }

    // 4. Skip pending stock recommendation signals for a session
    if (action === "SKIP_STOCK") {
      const symbols = Array.isArray(body.symbols) ? body.symbols.filter(Boolean) : [];
      const whereClause = body.sessionDate
        ? {
            status: "PENDING",
            run: { marketSessionDate: new Date(`${body.sessionDate}T00:00:00.000Z`) },
            ...(symbols.length > 0 ? { symbol: { in: symbols } } : {}),
          }
        : {
            status: "PENDING",
            ...(symbols.length > 0 ? { symbol: { in: symbols } } : {}),
          };
      const updated = await prisma.stockRecommendationItem.updateMany({
        where: whereClause,
        data: { status: "SKIPPED" },
      });
      return NextResponse.json({ ok: true, skippedCount: updated.count, message: `Skipped ${updated.count} stock signal(s).` });
    }

    // 5. Mark an IPO as applied (idempotent)
    if (action === "MARK_IPO_APPLIED") {
      if (!body.symbol) {
        return NextResponse.json({ ok: false, error: "symbol is required" }, { status: 400 });
      }
      const ipo = await prisma.ipoListing.findUnique({ where: { symbol: body.symbol } });
      if (!ipo) return NextResponse.json({ ok: false, error: `IPO ${body.symbol} not found` }, { status: 404 });
      const existing = await prisma.ipoApplicationRecord.findFirst({
        where: { ipoId: ipo.id, status: { in: ["APPLIED", "ALLOTTED"] } },
      });
      if (existing) {
        return NextResponse.json({ ok: true, alreadyApplied: true, message: `${ipo.companyName} is already marked applied.` });
      }
      await prisma.ipoApplicationRecord.create({
        data: {
          ipoId: ipo.id,
          symbol: ipo.symbol,
          lotsApplied: 1,
          bidPrice: ipo.priceCap,
          totalAmountBlocked: ipo.priceCap * ipo.lotSize,
          status: "APPLIED",
        },
      });
      return NextResponse.json({ ok: true, message: `Marked ${ipo.companyName} (1 lot) applied.` });
    }

    // 6. Approve low-confidence transaction auto-categorization
    if (action === "APPROVE_TX") {
      if (!body.transactionId) {
        return NextResponse.json({ ok: false, error: "transactionId is required" }, { status: 400 });
      }
      const tx = await prisma.transaction.update({
        where: { id: body.transactionId },
        data: { confidence: 1.0 },
        include: { category: true },
      });
      if (tx.category?.name) {
        await teachMerchantCategory(tx.merchant, tx.category.name).catch(() => {});
      }
      return NextResponse.json({ ok: true, message: `Confirmed "${tx.category?.name || "category"}" for ${tx.merchant}.` });
    }

    // 7. Renew Gmail watch
    if (action === "RENEW_WATCH") {
      await ensureActiveGmailWatch();
      return NextResponse.json({ ok: true, message: "Gmail watch renewed." });
    }

    return NextResponse.json({ ok: false, error: `Unknown notification action: ${action}` }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Notification action failed";
    console.error("[api/notifications/action] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

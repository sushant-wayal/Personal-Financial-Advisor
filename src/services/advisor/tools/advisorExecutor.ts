/**
 * advisorExecutor.ts
 *
 * Dispatches LLM tool call requests to database query handlers.
 */

import { prisma } from "../../../lib/prisma";
import { getEnrichedBudgets } from "../../budgets";
import { listGoals, listCompletedGoals } from "../../goals";
import { getOrGenerateInvestmentSuggestion, calculateNextStreak } from "../../investmentEngine";
import { getTransactionImpact, updateProfileBalanceBy } from "../../balance";
import { reconcileGoalSpending } from "../../goalSpending";
import { clamp, resolveDateBounds, resolveTypeFilter, safeString } from "./advisorToolHelpers";
import type { ToolCallRequest, ToolCallResult, ToolName } from "./advisorToolTypes";

function parseSafeDate(val: unknown): Date | null {
    if (typeof val !== "string" || !val.trim()) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
}

async function resolveOrCreateCategoryId(name: string): Promise<string> {
    const existing = await prisma.category.findUnique({ where: { name } });
    if (existing) return existing.id;
    const created = await prisma.category.create({ data: { name } });
    return created.id;
}

export async function executeAdvisorTool(
    nameOrReq: ToolName | ToolCallRequest,
    argsInput?: Record<string, unknown>
): Promise<ToolCallResult> {
    const name = typeof nameOrReq === "string" ? nameOrReq : nameOrReq.name;
    const args = typeof nameOrReq === "string" ? (argsInput || {}) : (nameOrReq.args || {});

    try {
        let data: unknown;
        switch (name) {
            case "queryTransactions": {
                const limit = clamp(args.limit, 1, 100, 25);
                const typeFilter = resolveTypeFilter(args.type);
                const dateBounds = resolveDateBounds(args);
                const andConditions: Record<string, unknown>[] = [];
                if (dateBounds.gte || dateBounds.lt) andConditions.push({ timestamp: dateBounds });
                if (typeFilter) andConditions.push({ OR: [{ transactionType: { in: typeFilter } }, { type: { in: typeFilter } }] });
                const where = andConditions.length > 0 ? { AND: andConditions } : {};
                const rows = await prisma.transaction.findMany({ where, take: limit, orderBy: { timestamp: "desc" } });
                data = { rows, total: rows.length };
                break;
            }
            case "aggregateTransactions": {
                const typeFilter = resolveTypeFilter(args.type);
                const dateBounds = resolveDateBounds(args);
                const andConditions: Record<string, unknown>[] = [];
                if (dateBounds.gte || dateBounds.lt) andConditions.push({ timestamp: dateBounds });
                if (typeFilter) andConditions.push({ OR: [{ transactionType: { in: typeFilter } }, { type: { in: typeFilter } }] });
                const where = andConditions.length > 0 ? { AND: andConditions } : {};
                const limit = clamp(args.limit, 1, 50, 15);
                const groupByField = typeof args.groupBy === "string" ? args.groupBy : "category";

                if (groupByField === "category") {
                    const groups = await prisma.transaction.groupBy({
                        by: ["categoryId"],
                        where,
                        _sum: { amount: true },
                        _count: { id: true },
                        _avg: { amount: true },
                        orderBy: { _sum: { amount: "desc" } },
                        take: limit,
                    });
                    const catIds = groups.map((g) => g.categoryId).filter(Boolean) as string[];
                    const categories = catIds.length > 0
                        ? await prisma.category.findMany({ where: { id: { in: catIds } } })
                        : [];
                    const catMap = new Map(categories.map((c) => [c.id, c.name]));
                    data = {
                        groupBy: "category",
                        groups: groups.map((g) => ({
                            category: g.categoryId ? catMap.get(g.categoryId) || "Uncategorized" : "Uncategorized",
                            totalAmount: g._sum.amount ?? 0,
                            count: g._count.id,
                            avgAmount: g._avg.amount ?? 0,
                        })),
                    };
                } else if (groupByField === "merchant") {
                    const groups = await prisma.transaction.groupBy({
                        by: ["merchant"],
                        where,
                        _sum: { amount: true },
                        _count: { id: true },
                        _avg: { amount: true },
                        orderBy: { _sum: { amount: "desc" } },
                        take: limit,
                    });
                    data = {
                        groupBy: "merchant",
                        groups: groups.map((g) => ({
                            merchant: g.merchant,
                            totalAmount: g._sum.amount ?? 0,
                            count: g._count.id,
                            avgAmount: g._avg.amount ?? 0,
                        })),
                    };
                } else {
                    const total = await prisma.transaction.aggregate({
                        where,
                        _sum: { amount: true },
                        _count: { id: true },
                        _avg: { amount: true },
                    });
                    data = {
                        groupBy: groupByField,
                        totalAmount: total._sum.amount ?? 0,
                        count: total._count.id,
                        avgAmount: total._avg.amount ?? 0,
                    };
                }
                break;
            }
            case "queryGoals": {
                const statusFilter = typeof args.status === "string" ? args.status.trim().toUpperCase() : "";
                const priorityFilter = typeof args.priority === "number" && Number.isFinite(args.priority) ? args.priority : null;
                const limit = args.limit !== undefined ? clamp(args.limit, 1, 100, 50) : undefined;

                const [derivedActive, completedRows] = await Promise.all([
                    statusFilter === "COMPLETED" ? Promise.resolve([]) : listGoals(),
                    statusFilter === "ACTIVE" ? Promise.resolve([]) : listCompletedGoals(),
                ]);

                let goals = [...derivedActive, ...completedRows].map((g) => {
                    const spentAmount = Math.max(0, Number(g.spentAmount || 0));
                    const resultantTargetAmount = Math.max(0, Number(g.resultantTargetAmount ?? (g.targetAmount - spentAmount)));
                    const remainingShortfall = Math.max(0, Number((resultantTargetAmount - (g.currentAmount || 0)).toFixed(2)));
                    return {
                        ...g,
                        spentAmount,
                        resultantTargetAmount,
                        remainingShortfall,
                        isFunded: String(g.status || "ACTIVE").toUpperCase() === "COMPLETED"
                            || resultantTargetAmount <= 0
                            || (g.currentAmount || 0) >= resultantTargetAmount,
                    };
                });

                if (statusFilter) {
                    goals = goals.filter((g) => String(g.status || "ACTIVE").toUpperCase() === statusFilter);
                }
                if (priorityFilter !== null) {
                    goals = goals.filter((g) => g.priority === priorityFilter);
                }
                if (limit !== undefined) {
                    goals = goals.slice(0, limit);
                }
                data = { goals, total: goals.length };
                break;
            }
            case "querySubscriptions": {
                const subscriptions = await prisma.subscription.findMany({ where: { active: true } });
                data = { subscriptions, total: subscriptions.length };
                break;
            }
            case "queryCategories": {
                const categories = await prisma.category.findMany({ orderBy: { name: "asc" } });
                data = { categories, total: categories.length };
                break;
            }
            case "getFinancialProfile": {
                const profile = await prisma.financialProfile.findFirst();
                data = { profile };
                break;
            }
            case "queryBudgets": {
                const budgets = await getEnrichedBudgets();
                data = { budgets };
                break;
            }
            case "getInvestmentSuggestion": {
                const suggestion = await getOrGenerateInvestmentSuggestion();
                data = { suggestion };
                break;
            }
            case "queryMemories": {
                const limit = clamp(args.limit, 1, 50, 15);
                const tag = typeof args.tag === "string" ? args.tag : undefined;
                const where: Record<string, unknown> = {
                    OR: [
                        { expiresAt: null },
                        { expiresAt: { gt: new Date() } },
                    ],
                };
                if (tag) {
                    where.tags = { contains: tag };
                }
                const memories = await prisma.aIMemory.findMany({
                    where,
                    take: limit,
                    orderBy: { updatedAt: "desc" },
                });
                data = {
                    memories: memories.map((m) => ({
                        id: m.id,
                        key: m.key,
                        name: m.name,
                        value: m.value,
                        tags: m.tags,
                        updatedAt: m.updatedAt,
                    })),
                    total: memories.length,
                };
                break;
            }
            case "queryInsights": {
                const limit = clamp(args.limit, 1, 30, 10);
                const type = safeString(args.type);
                const insights = await prisma.financialInsight.findMany({
                    where: type ? { type } : undefined,
                    take: limit,
                    orderBy: { createdAt: "desc" },
                });
                data = { insights, total: insights.length };
                break;
            }
            case "addTransaction": {
                const merchant = safeString(args.merchant);
                const rawAmount = Number(args.amount);
                const txType = (safeString(args.type) || "DEBIT").toUpperCase();
                if (!merchant || !Number.isFinite(rawAmount) || rawAmount <= 0) {
                    throw new Error("Valid merchant and positive amount are required.");
                }
                const categoryName = safeString(args.category);
                const categoryId = categoryName ? await resolveOrCreateCategoryId(categoryName) : null;
                const timestamp = parseSafeDate(args.date) ?? new Date();
                const signedImpact = getTransactionImpact(rawAmount, txType, txType);
                const tx = await prisma.$transaction(async (db) => {
                    const created = await db.transaction.create({
                        data: {
                            amount: Math.abs(rawAmount),
                            merchant,
                            type: txType,
                            transactionType: txType,
                            categoryId,
                            notes: safeString(args.notes) ?? null,
                            timestamp,
                            source: "AI_ADVISOR",
                            raw: JSON.stringify(args),
                            rawText: `Added via advisor: ${merchant} ${rawAmount}`,
                        },
                    });
                    await updateProfileBalanceBy(signedImpact, db);
                    return created;
                });
                data = { success: true, transaction: tx };
                break;
            }
            case "updateTransaction": {
                const id = safeString(args.id);
                if (!id) throw new Error("Transaction id is required.");
                const existing = await prisma.transaction.findUnique({ where: { id } });
                if (!existing) throw new Error("Transaction not found.");
                const nextType = args.type !== undefined
                    ? (safeString(args.type) || existing.type).toUpperCase()
                    : existing.type;
                const nextTxType = args.type !== undefined
                    ? nextType
                    : (existing.transactionType || existing.type);
                const nextAmount = args.amount !== undefined ? Math.abs(Number(args.amount)) : Math.abs(existing.amount);
                if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
                    throw new Error("Amount must be a positive number.");
                }
                const categoryName = safeString(args.category);
                const categoryId = categoryName ? await resolveOrCreateCategoryId(categoryName) : undefined;
                const nextDate = args.date !== undefined ? parseSafeDate(args.date) : null;
                const oldImpact = getTransactionImpact(existing.amount, existing.type, existing.transactionType);
                const newImpact = getTransactionImpact(nextAmount, nextType, nextTxType);
                const tx = await prisma.$transaction(async (db) => {
                    const updated = await db.transaction.update({
                        where: { id },
                        data: {
                            amount: nextAmount,
                            type: nextType,
                            transactionType: nextTxType,
                            ...(args.merchant !== undefined ? { merchant: safeString(args.merchant) ?? existing.merchant } : {}),
                            ...(args.notes !== undefined ? { notes: safeString(args.notes) ?? null } : {}),
                            ...(categoryId ? { categoryId } : {}),
                            ...(nextDate ? { timestamp: nextDate } : {}),
                        },
                    });
                    await updateProfileBalanceBy(newImpact - oldImpact, db);
                    if (existing.goalId) await reconcileGoalSpending([existing.goalId], db);
                    return updated;
                });
                data = { success: true, transaction: tx };
                break;
            }
            case "deleteTransaction": {
                const id = safeString(args.id);
                if (!id) throw new Error("Transaction id is required.");
                const existing = await prisma.transaction.findUnique({ where: { id } });
                if (!existing) throw new Error("Transaction not found.");
                const impact = getTransactionImpact(existing.amount, existing.type, existing.transactionType);
                await prisma.$transaction(async (db) => {
                    await db.transaction.delete({ where: { id } });
                    await updateProfileBalanceBy(-impact, db);
                    if (existing.goalId) await reconcileGoalSpending([existing.goalId], db);
                });
                data = { success: true, deletedId: id };
                break;
            }
            case "addGoal": {
                const title = safeString(args.title);
                const targetAmount = Number(args.targetAmount);
                if (!title || !Number.isFinite(targetAmount) || targetAmount <= 0) {
                    throw new Error("Valid title and positive targetAmount are required.");
                }
                const goal = await prisma.goal.create({
                    data: {
                        title,
                        targetAmount,
                        goalType: safeString(args.goalType) || "PURCHASE",
                        targetDate: parseSafeDate(args.targetDate),
                        priority: clamp(args.priority, 1, 5, 3),
                    },
                });
                data = { success: true, goal };
                break;
            }
            case "updateGoal": {
                const id = safeString(args.id);
                if (!id) throw new Error("Goal id is required.");
                const goal = await prisma.goal.update({
                    where: { id },
                    data: {
                        ...(args.title !== undefined ? { title: safeString(args.title) } : {}),
                        ...(args.targetAmount !== undefined ? { targetAmount: Number(args.targetAmount) } : {}),
                        ...(args.currentAmount !== undefined ? { currentAmount: Number(args.currentAmount) } : {}),
                        ...(args.status !== undefined ? { status: safeString(args.status)?.toUpperCase() } : {}),
                        ...(args.priority !== undefined ? { priority: clamp(args.priority, 1, 5, 3) } : {}),
                    },
                });
                data = { success: true, goal };
                break;
            }
            case "deleteGoal": {
                const id = safeString(args.id);
                if (!id) throw new Error("Goal id is required.");
                await prisma.goal.delete({ where: { id } });
                data = { success: true, deletedId: id };
                break;
            }
            case "addBudget": {
                const categoryName = safeString(args.categoryName);
                const monthlyLimit = Number(args.monthlyLimit);
                if (!categoryName || !Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
                    throw new Error("Valid categoryName and positive monthlyLimit are required.");
                }
                const categoryId = await resolveOrCreateCategoryId(categoryName);
                const budget = await prisma.categoryBudget.create({
                    data: { categoryId, monthlyLimit, rollover: Boolean(args.rollover) },
                });
                data = { success: true, budget };
                break;
            }
            case "updateBudget": {
                const id = safeString(args.id);
                if (!id) throw new Error("Budget id is required.");
                const budget = await prisma.categoryBudget.update({
                    where: { id },
                    data: {
                        ...(args.monthlyLimit !== undefined ? { monthlyLimit: Number(args.monthlyLimit) } : {}),
                        ...(args.rollover !== undefined ? { rollover: Boolean(args.rollover) } : {}),
                    },
                });
                data = { success: true, budget };
                break;
            }
            case "deleteBudget": {
                const id = safeString(args.id);
                if (!id) throw new Error("Budget id is required.");
                await prisma.categoryBudget.delete({ where: { id } });
                data = { success: true, deletedId: id };
                break;
            }
            case "addSubscription": {
                const merchant = safeString(args.merchant);
                const amount = Number(args.amount);
                const interval = (safeString(args.interval) || "MONTHLY").toUpperCase();
                if (!merchant || !Number.isFinite(amount) || amount <= 0) {
                    throw new Error("Valid merchant and positive amount are required.");
                }
                const subscription = await prisma.subscription.create({
                    data: {
                        merchant,
                        amount,
                        interval,
                        nextCharge: parseSafeDate(args.nextCharge),
                        active: args.active !== undefined ? Boolean(args.active) : true,
                    },
                });
                data = { success: true, subscription };
                break;
            }
            case "updateSubscription": {
                const id = safeString(args.id);
                if (!id) throw new Error("Subscription id is required.");
                const subscription = await prisma.subscription.update({
                    where: { id },
                    data: {
                        ...(args.merchant !== undefined ? { merchant: safeString(args.merchant) } : {}),
                        ...(args.amount !== undefined ? { amount: Number(args.amount) } : {}),
                        ...(args.interval !== undefined ? { interval: safeString(args.interval)?.toUpperCase() } : {}),
                        ...(args.nextCharge !== undefined ? { nextCharge: parseSafeDate(args.nextCharge) } : {}),
                        ...(args.active !== undefined ? { active: Boolean(args.active) } : {}),
                    },
                });
                data = { success: true, subscription };
                break;
            }
            case "deleteSubscription": {
                const id = safeString(args.id);
                if (!id) throw new Error("Subscription id is required.");
                await prisma.subscription.delete({ where: { id } });
                data = { success: true, deletedId: id };
                break;
            }
            case "updateFinancialProfile": {
                const existing = await prisma.financialProfile.findFirst();
                if (!existing) throw new Error("Financial profile not found.");
                const profile = await prisma.financialProfile.update({
                    where: { id: existing.id },
                    data: {
                        ...(args.ownerName !== undefined ? { ownerName: safeString(args.ownerName) ?? existing.ownerName } : {}),
                        ...(typeof args.balance === "number" && Number.isFinite(args.balance) ? { balance: args.balance } : {}),
                        ...(typeof args.brokerBalance === "number" && Number.isFinite(args.brokerBalance) ? { brokerBalance: Math.max(0, Number(args.brokerBalance.toFixed(2))) } : {}),
                        ...(typeof args.emergencyFundMonths === "number" && Number.isInteger(args.emergencyFundMonths) && args.emergencyFundMonths >= 3 ? { emergencyFundMonths: args.emergencyFundMonths } : {}),
                        ...(args.currency !== undefined ? { currency: safeString(args.currency)?.toUpperCase() ?? existing.currency } : {}),
                    },
                });
                data = { success: true, profile };
                break;
            }
            case "getInvestmentHistory": {
                const history = await prisma.investmentHistory.findMany({ orderBy: { investedAt: "desc" } });
                const profile = await prisma.financialProfile.findFirst({ select: { investmentStreak: true } });
                data = {
                    history,
                    totalLifetimeInvested: history.reduce((sum, h) => sum + h.totalInvested, 0),
                    completedCycles: history.length,
                    streak: profile?.investmentStreak ?? 0,
                };
                break;
            }
            case "updateInvestmentAllocations": {
                const active = await prisma.investmentSuggestion.findFirst({
                    where: { status: "ACTIVE" },
                    orderBy: { createdAt: "desc" },
                });
                if (!active) throw new Error("No active investment suggestion found.");
                const updated = await prisma.investmentSuggestion.update({
                    where: { id: active.id },
                    data: {
                        isManuallyEdited: true,
                        editedEquity: args.equity != null ? Number(args.equity) : active.suggestedEquity,
                        editedDebt: args.debt != null ? Number(args.debt) : active.suggestedDebt,
                        editedGold: args.gold != null ? Number(args.gold) : active.suggestedGold,
                    },
                });
                data = { ok: true, updated };
                break;
            }
            case "markInvestmentCompleted": {
                const active = await prisma.investmentSuggestion.findFirst({
                    where: { status: "ACTIVE" },
                    orderBy: { createdAt: "desc" },
                });
                if (!active) throw new Error("No active investment suggestion found.");
                const now = new Date();
                const eq = active.isManuallyEdited ? (active.editedEquity ?? 0) : active.suggestedEquity;
                const dbAmt = active.isManuallyEdited ? (active.editedDebt ?? 0) : active.suggestedDebt;
                const gd = active.isManuallyEdited ? (active.editedGold ?? 0) : active.suggestedGold;
                const totalInvested = eq + dbAmt + gd;
                const result = await prisma.$transaction(async (db) => {
                    const historyRecord = await db.investmentHistory.create({
                        data: {
                            suggestionId: active.id,
                            phase: active.phase,
                            rawSurplus: active.rawSurplus,
                            totalInvested,
                            equity: eq,
                            debt: dbAmt,
                            gold: gd,
                            investedAt: now,
                            notes: safeString(args.notes) ?? null,
                        },
                    });
                    await db.investmentSuggestion.update({
                        where: { id: active.id },
                        data: { status: "INVESTED", investedAt: now },
                    });
                    const lastRecorded = await db.investmentHistory.findFirst({
                        where: { id: { not: historyRecord.id } },
                        orderBy: { investedAt: "desc" },
                    });
                    const profile = await db.financialProfile.findFirst();
                    const newStreak = calculateNextStreak(profile?.investmentStreak ?? 0, lastRecorded?.investedAt ?? null, now);
                    if (profile) {
                        await db.financialProfile.update({
                            where: { id: profile.id },
                            data: { investmentStreak: newStreak },
                        });
                    }
                    return { historyRecord, streak: newStreak };
                });
                data = { ok: true, ...result };
                break;
            }
            default:
                return { name, data: null, error: `Unknown tool: ${name}` };
        }
        return { name, data };
    } catch (err) {
        return { name, data: null, error: err instanceof Error ? err.message : String(err) };
    }
}

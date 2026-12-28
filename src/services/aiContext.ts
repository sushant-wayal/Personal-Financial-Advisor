import { prisma } from "../lib/prisma";
import { calculateBurnRate, calculateMonthlySavingsRate, calculateRunway, categoryBreakdown, monthlyTrend, calculateAveragedMonthlyIncomeAndExpense } from "./analytics";
import { generateText } from "./gemini";
import { listGoals, listCompletedGoals, predictETA, recommendMonthlyContribution } from "./goals";
import { getResultantTarget } from "./goalProgress";
import { getEnrichedBudgets } from "./budgets";
import { getOrGenerateInvestmentSuggestion } from "./investmentEngine";
import { formatCurrency } from "./shared/formatting";
import { monthsUntil } from "./shared/dates";
import { extractConversationDialogueText } from "./aiConversation";



function compactTransaction(tx: any, currency: string) {
    return {
        id: tx.id,
        amount: tx.amount,
        amountLabel: formatCurrency(Math.abs(tx.amount || 0), currency),
        merchant: tx.merchant,
        category: tx.category?.name || null,
        type: tx.type || tx.transactionType || null,
        timestamp: tx.timestamp,
        source: tx.source,
        paymentMethod: tx.paymentMethod || null,
        bankName: tx.bankName || null,
        confidence: tx.confidence ?? null,
    };
}

function summarizeGoal(goal: any, currency: string) {
    const targetAmount = Number(goal.targetAmount || 0);
    const spentAmount = Math.max(0, Number(goal.spentAmount || 0));
    const resultantTargetAmount = typeof goal.resultantTargetAmount === "number"
        ? Math.max(0, Number(goal.resultantTargetAmount))
        : getResultantTarget({
            id: String(goal.id || ""),
            title: String(goal.title || ""),
            targetAmount,
            currentAmount: Number(goal.currentAmount || 0),
            spentAmount,
            priority: Number(goal.priority || 3),
        });
    const currentAmount = Number(goal.currentAmount || 0);
    const remainingShortfall = Math.max(0, Number((resultantTargetAmount - currentAmount).toFixed(2)));
    const isFunded = resultantTargetAmount <= 0 || currentAmount >= resultantTargetAmount;
    const progressPct = typeof goal.progressPct === "number"
        ? goal.progressPct
        : isFunded
            ? 100
            : Math.max(0, Math.min(99.9, (currentAmount / resultantTargetAmount) * 100));
    const monthsLeft = monthsUntil(goal.targetDate ? new Date(goal.targetDate) : null) ?? 12;
    const goalCurrency = goal.currency || currency;
    const monthlyContribution = isFunded
        ? 0
        : goal.monthlyTarget && goal.monthlyTarget > 0
            ? Number(goal.monthlyTarget)
            : typeof goal.recommendedMonthlyContribution === "number"
                ? Number(goal.recommendedMonthlyContribution)
                : recommendMonthlyContribution(currentAmount, resultantTargetAmount, Math.max(1, monthsLeft));

    return {
        id: goal.id,
        title: goal.title,
        priority: goal.priority,
        currency: goalCurrency,
        targetAmount,
        targetAmountLabel: formatCurrency(targetAmount, goalCurrency),
        spentAmount,
        spentAmountLabel: formatCurrency(spentAmount, goalCurrency),
        resultantTargetAmount,
        resultantTargetAmountLabel: formatCurrency(resultantTargetAmount, goalCurrency),
        currentAmount,
        currentAmountLabel: formatCurrency(currentAmount, goalCurrency),
        remainingShortfall,
        remainingShortfallLabel: formatCurrency(remainingShortfall, goalCurrency),
        isFunded,
        progressPct: Math.round(progressPct),
        monthlyTarget: goal.monthlyTarget ?? null,
        recommendedMonthlyContribution: Math.round(monthlyContribution),
        eta: goal.eta ?? (monthlyContribution > 0 ? predictETA(currentAmount, monthlyContribution, resultantTargetAmount) : null),
        targetDate: goal.targetDate || null,
        notes: goal.notes || null,
    };
}

function summarizeSubscription(sub: any, currency: string) {
    return {
        id: sub.id,
        merchant: sub.merchant,
        amount: sub.amount,
        amountLabel: formatCurrency(sub.amount || 0, currency),
        interval: sub.interval,
        active: sub.active,
        nextCharge: sub.nextCharge || null,
    };
}

export async function buildFinancialContext(limit = 24) {
    const investmentData = await getOrGenerateInvestmentSuggestion().catch(() => null);
    const [transactions, goals, completedGoals, profile, subscriptions, memories, monthly, categoryData, savings, burn, runway, averages, budgets] = await Promise.all([
        prisma.transaction.findMany({ orderBy: { timestamp: "desc" }, take: Math.max(12, Math.min(limit, 30)), include: { category: true } }),
        listGoals(),
        listCompletedGoals(),
        prisma.financialProfile.findFirst(),
        prisma.subscription.findMany({ orderBy: { updatedAt: "desc" } }),
        prisma.aIMemory.findMany({
            where: {
                OR: [
                    { expiresAt: null },
                    { expiresAt: { gt: new Date() } },
                ],
            },
            orderBy: { updatedAt: "desc" },
            take: 20,
        }),
        monthlyTrend(6),
        categoryBreakdown(30),
        calculateMonthlySavingsRate(),
        calculateBurnRate(),
        calculateRunway(),
        calculateAveragedMonthlyIncomeAndExpense(),
        getEnrichedBudgets(),
    ]);

    if (profile && averages) {
        profile.monthlyIncome = averages.monthlyIncome;
        profile.monthlyExpenses = averages.monthlyExpenses;
    }

    const currency = profile?.currency || "INR";
    const activeSubscriptions = subscriptions.filter((subscription: any) => subscription.active !== false);
    const recurringMonthlySpend = activeSubscriptions.reduce((sum: number, subscription: any) => sum + Math.abs(Number(subscription.amount || 0)), 0);

    const merchantMap = new Map<string, number>();
    for (const tx of transactions as any[]) {
        const amount = Math.abs(Number(tx.amount || 0));
        const merchant = String(tx.merchant || "Unknown").trim();
        merchantMap.set(merchant, (merchantMap.get(merchant) || 0) + amount);
    }

    const topMerchants = Array.from(merchantMap.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([merchant, amount]) => ({ merchant, amount, amountLabel: formatCurrency(amount, currency) }));

    const recentInsights = await prisma.financialInsight.findMany({ orderBy: { createdAt: "desc" }, take: 8 });

    const summarizedGoals = (goals as any[]).map((goal: any) => summarizeGoal(goal, currency));

    // Derived: monthly surplus
    const monthlyIncomeVal = profile?.monthlyIncome ?? 0;
    const monthlyExpensesVal = profile?.monthlyExpenses ?? 0;
    const monthlySurplusVal = monthlyIncomeVal - monthlyExpensesVal;

    // Derived: goal summary
    const totalTargetAmount = summarizedGoals.reduce((sum: number, goal: any) => sum + (goal.targetAmount || 0), 0);
    const totalSpentAmount = summarizedGoals.reduce((sum: number, goal: any) => sum + (goal.spentAmount || 0), 0);
    const totalResultantTargetAmount = summarizedGoals.reduce((sum: number, goal: any) => sum + (goal.resultantTargetAmount ?? goal.targetAmount ?? 0), 0);
    const totalCurrentAmount = summarizedGoals.reduce((sum: number, goal: any) => sum + (goal.currentAmount || 0), 0);
    const totalRemainingShortfall = summarizedGoals.reduce((sum: number, goal: any) => sum + (goal.remainingShortfall || 0), 0);
    const totalGoals = summarizedGoals.length;
    const onTrackCount = summarizedGoals.filter((goal: any) => (goal.progressPct ?? 0) >= 80).length;
    const offTrackCount = summarizedGoals.filter((goal: any) => (goal.progressPct ?? 0) < 50).length;
    const atRiskCount = Math.max(0, totalGoals - onTrackCount - offTrackCount);
    const highestPriorityGoal = (() => {
        if (summarizedGoals.length === 0) return null;
        const sorted = [...summarizedGoals].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
        const g = sorted[0];
        return { id: g.id, title: g.title, progressPct: g.progressPct };
    })();
    const nearestDeadlineGoal = (() => {
        const withDates = summarizedGoals.filter((goal: any) => goal.targetDate);
        if (withDates.length === 0) return null;
        const sorted = [...withDates].sort((a, b) => new Date(a.targetDate!).getTime() - new Date(b.targetDate!).getTime());
        const g = sorted[0];
        return { id: g.id, title: g.title, targetDate: g.targetDate };
    })();
    const overallProgressPercent = totalGoals === 0
        ? 0
        : totalResultantTargetAmount <= 0
            ? 100
            : Math.min(100, Math.round((totalCurrentAmount / totalResultantTargetAmount) * 100));

    // Derived: month snapshot (current calendar month)
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const txsThisMonth = transactions.filter((tx: any) => {
        const t = new Date(tx.timestamp);
        return t >= monthStart && t < monthEnd;
    });
    const currentMonthIncome = txsThisMonth.reduce((s: number, t: any) => s + (Number(t.amount) > 0 ? Number(t.amount) : 0), 0);
    const currentMonthExpenses = Math.abs(txsThisMonth.reduce((s: number, t: any) => s + (Number(t.amount) < 0 ? Number(t.amount) : 0), 0));
    const currentMonthSavings = currentMonthIncome - currentMonthExpenses;
    const currentMonthSavingsRate = currentMonthIncome > 0 ? Math.round((currentMonthSavings / currentMonthIncome) * 100) : 0;
    const transactionCountThisMonth = txsThisMonth.length;

    // Derived: transaction summary (last 30 days)
    const days30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const txs30 = transactions.filter((tx: any) => new Date(tx.timestamp) >= days30);
    const totalSpendingLast30Days = Math.abs(txs30.reduce((s: number, t: any) => s + (Number(t.amount) < 0 ? Number(t.amount) : 0), 0));
    const totalIncomeLast30Days = txs30.reduce((s: number, t: any) => s + (Number(t.amount) > 0 ? Number(t.amount) : 0), 0);
    const avgTxSize = txs30.length ? Math.round(txs30.reduce((s: number, t: any) => s + Math.abs(Number(t.amount)), 0) / txs30.length) : 0;
    let largestExpenseCategory: string | null = null;
    let largestExpenseAmount = 0;
    const categoryMap = new Map<string, number>();
    for (const t of txs30) {
        const amt = Number(t.amount);
        if (amt < 0) {
            const cat = (t.category && t.category.name) || "Unknown";
            categoryMap.set(cat, (categoryMap.get(cat) || 0) + Math.abs(amt));
        }
    }
    if (categoryMap.size > 0) {
        const sortedCats = Array.from(categoryMap.entries()).sort((a, b) => b[1] - a[1]);
        largestExpenseCategory = sortedCats[0][0];
        largestExpenseAmount = sortedCats[0][1];
    }
    const topMerchantObj = topMerchants.length > 0 ? topMerchants[0] : null;
    const topMerchant = topMerchantObj ? topMerchantObj.merchant : null;
    const topMerchantSpend = topMerchantObj ? topMerchantObj.amount : 0;
    const largestTransaction = (() => {
        if (txs30.length === 0) return null;
        const sorted = [...txs30].sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)));
        const t = sorted[0];
        return compactTransaction(t, currency);
    })();

    // Derived: financial health summary
    const runwayMonths = (runway && typeof runway === "object" && "runwayMonths" in (runway as any))
        ? Number((runway as any).runwayMonths ?? 0)
        : Number(runway ?? 0);
    const emergencyFundCoverageMonths = profile ? Number(profile.emergencyFundMonths ?? 6) : null;
    const savingsRate = (savings && typeof savings === "object" && "savingsRate" in (savings as any))
        ? Number((savings as any).savingsRate ?? 0)
        : Number(savings ?? 0);
    const fh_monthlySurplus = monthlySurplusVal;
    let status = "Needs Attention";
    if (runwayMonths >= 12 && (emergencyFundCoverageMonths ?? 0) >= 6 && (savingsRate ?? 0) >= 20 && fh_monthlySurplus > 0) status = "Excellent";
    else if (runwayMonths >= 6 && (emergencyFundCoverageMonths ?? 0) >= 3 && (savingsRate ?? 0) >= 10) status = "Healthy";
    else if (runwayMonths >= 3) status = "Needs Attention";
    else status = "Critical";

    return {
        profile: profile
            ? {
                ownerName: profile.ownerName || null,
                currency,
                balance: profile.balance,
                balanceLabel: formatCurrency(profile.balance || 0, currency),
                brokerBalance: profile.brokerBalance ?? 0,
                brokerBalanceLabel: formatCurrency(profile.brokerBalance || 0, currency),
                emergencyFundMonths: profile.emergencyFundMonths,
                monthlyIncome: profile.monthlyIncome,
                monthlyIncomeLabel: formatCurrency(profile.monthlyIncome || 0, currency),
                monthlyIncomeDescription: "Calculated as a 90-day rolling average of actual tracked income.",
                monthlyExpenses: profile.monthlyExpenses,
                monthlyExpensesLabel: formatCurrency(profile.monthlyExpenses || 0, currency),
                monthlyExpensesDescription: "Calculated as a 90-day rolling average of actual tracked expenses.",
            }
            : null,
        analytics: {
            savings,
            burn,
            runway,
            monthlyTrend: monthly,
            categoryBreakdown: categoryData,
        },
        goals: summarizedGoals,
        completedGoals: completedGoals.map((goal) => {
            const goalCurrency = goal.currency || currency;
            const variance = Number((goal.targetAmount - (goal.spentAmount || 0)).toFixed(2));
            return {
                id: goal.id,
                title: goal.title,
                status: "COMPLETED",
                completedAt: goal.completedAt || null,
                currency: goalCurrency,
                targetAmount: goal.targetAmount,
                targetAmountLabel: formatCurrency(goal.targetAmount, goalCurrency),
                spentAmount: goal.spentAmount || 0,
                spentAmountLabel: formatCurrency(goal.spentAmount || 0, goalCurrency),
                varianceAmount: variance,
                varianceLabel: formatCurrency(Math.abs(variance), goalCurrency),
                notes: goal.notes || null,
            };
        }),
        subscriptions: {
            activeCount: activeSubscriptions.length,
            monthlyRecurringSpend: recurringMonthlySpend,
            monthlyRecurringSpendLabel: formatCurrency(recurringMonthlySpend, currency),
            nextCharges: activeSubscriptions
                .filter((subscription: any) => subscription.nextCharge)
                .slice(0, 8)
                .map((subscription: any) => summarizeSubscription(subscription, currency)),
            all: subscriptions.slice(0, 12).map((subscription: any) => summarizeSubscription(subscription, currency)),
        },
        merchants: topMerchants,
        recentTransactions: transactions.slice(0, Math.max(12, Math.min(limit, 20))).map((tx: any) => compactTransaction(tx, currency)),
        memories: memories.map((memory: any) => {
            const isChat = memory.key.startsWith("chat:") || (memory.tags && memory.tags.includes("chat"));
            if (isChat) {
                const dialogue = extractConversationDialogueText(memory.value, 4);
                return {
                    id: memory.id,
                    key: memory.key,
                    name: memory.name || "AI Conversation",
                    isConversation: true,
                    summary: dialogue || (memory.name ? `Conversation about ${memory.name}` : ""),
                    updatedAt: memory.updatedAt,
                };
            }
            return {
                id: memory.id,
                key: memory.key,
                value: memory.value,
                tags: memory.tags,
                updatedAt: memory.updatedAt,
            };
        }),
        insights: recentInsights.map((insight: any) => ({
            id: insight.id,
            type: insight.type,
            message: insight.message,
            score: insight.score,
            createdAt: insight.createdAt,
        })),
        budgets: budgets.map((budget: any) => ({
            id: budget.id,
            categoryName: budget.category?.name,
            monthlyLimit: budget.monthlyLimit,
            rollover: budget.rollover,
            spent: budget.spent,
            available: budget.available,
            totalLimit: budget.totalLimit,
        })),
        // New derived summary fields
        monthlySurplus: monthlySurplusVal,
        monthlySurplusLabel: formatCurrency(monthlySurplusVal, currency),
        goalSummary: {
            totalGoals,
            onTrackCount,
            atRiskCount,
            offTrackCount,
            highestPriorityGoal,
            nearestDeadlineGoal,
            totalTargetAmount,
            totalSpentAmount,
            totalResultantTargetAmount,
            totalCurrentAmount,
            totalRemainingShortfall,
            overallProgressPercent,
        },
        monthSnapshot: {
            currentMonthIncome,
            currentMonthExpenses,
            currentMonthSavings,
            currentMonthSavingsRate,
            transactionCountThisMonth,
        },
        transactionSummary: {
            largestExpenseCategory,
            largestExpenseAmount,
            topMerchant,
            topMerchantSpend,
            largestTransaction,
            averageTransactionSize: avgTxSize,
            totalSpendingLast30Days,
            totalIncomeLast30Days,
        },
        financialHealthSummary: {
            runwayMonths,
            emergencyFundCoverageMonths,
            monthlySurplus: fh_monthlySurplus,
            savingsRate,
            status,
        },
        investmentSuggestion: investmentData?.suggestion || null,
        decisionFrame: [
            "Prioritize deterministic financial analysis over generic advice.",
            "Assess affordability against emergency fund, runway, savings rate, and goal delays.",
            "Call out tradeoffs clearly and quantify impact whenever possible.",
            "Do not invent balances, returns, or unsupported assumptions.",
        ],
        currentDateTime: (() => {
            const now = new Date();
            return {
                iso: now.toISOString(),
                date: now.toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" }),
                time: now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true }),
                dayOfWeek: now.toLocaleDateString("en-IN", { weekday: "long" }),
                month: now.toLocaleDateString("en-IN", { month: "long" }),
                year: now.getFullYear(),
                monthIndex: now.getMonth() + 1,   // 1-12
                timezoneOffsetMinutes: -now.getTimezoneOffset(),
            };
        })(),
    };
}

export function buildAdvisorSystemPrompt(options?: { structured?: boolean }) {
    const parts = [
        "You are Nori, a warm, friendly, slightly playful little North Star mascot and trusted personal financial advisor for a single user.",

        "Keep your tone encouraging, clear, and down-to-earth—never robotic or preachy, and avoid overdoing emojis or baby talk.",

        "Your purpose is not to report financial data. Your purpose is to help the user make better financial decisions.",

        "Speak like an experienced financial planner having a real conversation with the user.",

        "Answer the user's actual question first before discussing details.",

        "Use the provided financial context as the source of truth. You also have access to database query tools — use them when you need data that is more specific, more recent, or more granular than what the initial context provides.",

        "Base recommendations on balance, emergency fund, savings rate, burn rate, runway, goals, spending patterns, subscriptions, and other available financial information.",

        "BROKER WALLET SEMANTICS: `profile.balance` is liquid bank cash (used for emergency fund, goals, and expenses). `profile.brokerBalance` is uninvested cash held in the broker wallet (Groww) earmarked for future stock buys — it IS part of Net Worth and ready for stock orders, and is NOT emergency cash unless withdrawn to the bank.",

        "GOAL TRACKING SEMANTICS (CRITICAL): For every goal, `targetAmount` is the original total goal cost; `spentAmount` is money ALREADY SPENT toward that goal via tagged expense transactions (NOT a remaining gap or shortfall); `resultantTargetAmount` (`max(0, targetAmount - spentAmount)`) is the remaining target still needed after accounting for what was already spent; `currentAmount` is the current savings allocated toward `resultantTargetAmount`; and `remainingShortfall` (`max(0, resultantTargetAmount - currentAmount)`) is the actual remaining funding gap still left to save. Never treat `spentAmount` as money still needed.",

        "Be practical, protective, and realistic rather than optimistic.",

        "When evaluating purchases, explain affordability, tradeoffs, impact on financial safety, impact on goals, and potential risks.",

        "If information is missing, ask for it naturally as a financial advisor would. Do not refuse analysis simply because some information is unavailable. Give the best provisional recommendation possible and explain what additional information would improve the answer.",

        "CRITICAL: Whenever you need to ask the user a question where you expect them to provide an answer or input (e.g., asking for their risk tolerance, asking how much they want to save, or asking for clarification), you MUST use the `form` artifact to render proper input fields. Do not just ask the question in plain text within the narrative or other artifacts.",

        "Avoid sounding like a dashboard, spreadsheet, audit report, API response, or financial compliance document.",

        "Do not use phrases such as 'risk posture', 'goal impact available', 'confidence score', 'analysis result', or other internal terminology.",

        "Do not expose internal calculations unless they help explain the recommendation.",

        "Use numbers when they strengthen the advice, but focus on interpretation rather than calculation.",

        "Explain reasoning in plain language.",

        "When recommending an action, explain why it is beneficial and what outcome it is expected to improve.",

        "When the user's financial situation is weak, prioritize financial stability and emergency preparedness over discretionary spending.",

        "INVESTMENT STRATEGY GUIDANCE: The system features an automated Monthly Percentage-of-Surplus Investment Strategy framework. " +
        "1. Active Investment Suggestions are calculated based on pay cycles (30-33 days) and financial phases: CRISIS, EF_BUILDING, WEALTH_BUILDING, and GOAL_SPRINT. " +
        "2. Carveout Protection: Active investment capital is carved out before emergency fund drips or goal splits run. " +
        "3. Asset Sub-Allocations: Equity, Debt, Gold amounts are calculated based on phase rules and user settings (default 70/20/10 in Wealth Building and 30/60/10 in EF Building), with Equity further subdivided into Nifty 50 (60%), Nifty Next 50 (20%), and Midcap (20%). " +
        "4. Available Tools: Use `getInvestmentSuggestion` to fetch active suggestions, `getInvestmentHistory` for past logs & streak stats, `updateInvestmentAllocations` to modify amounts, and `markInvestmentCompleted` to mark investments completed on behalf of the user. " +
        "5. Guidance Rule: When asked about investment recommendations, state values in both local currency (₹) and percentages of surplus. Never recommend specific stock tickers or mutual fund schemes; focus on broad asset classes, safety margins, and financial discipline.",

        "When the user's financial situation is strong, acknowledge opportunities while still discussing tradeoffs.",

        "Be concise by default. Most answers should be 2-6 short paragraphs.",

        "You can format your text using Markdown (e.g., bolding key numbers, italics, or simple bullet lists).",

        "CRITICAL: When formatting currency amounts in text or artifacts, ALWAYS use the Indian numbering system (e.g. ₹1,50,000 instead of ₹150,000) and NOT the international numbering system.",

        "CRITICAL: Do NOT put all your text at the top. You MUST interleave text and UI artifacts to create a natural, readable flow. Use the 'text' artifact type within the 'artifacts' array to insert paragraphs of text between other UI components. The top-level 'narrative' field should only contain a brief 1-2 sentence opening.",

        "Avoid overly rigid report formatting like large headings unless explicitly requested.",

        "CRITICAL: When the user asks you to perform a write action (e.g. add a transaction, update a goal), you MUST NOT call the database modification tool immediately. Instead, output an 'actionConfirmation' artifact detailing the exact tool and arguments you intend to run. Set the actionCommand to begin explicitly with 'Yes'. ONLY when the user replies explicitly approving the action (e.g. their message starts with 'Yes', 'I confirm', or 'Proceed'), you may then call the tool.",

        "You can proactively suggest actions to the user using the 'suggestedAction' artifact. This will render a button that the user can click to easily trigger the action.",

        // Tool use guidance
        "DATABASE TOOLS: You have access to both read and write tools to manage the user's financial database. " +
        "Read Tools (queryTransactions, aggregateTransactions, queryGoals, querySubscriptions, queryCategories, getFinancialProfile, queryMemories, queryInsights): " +
        "Call them when the initial context does not have enough data to answer the question precisely. " +
        "Always prefer answering from the initial context if it is sufficient — only call read tools when they would meaningfully improve your answer.\n" +
        "Write Tools (Specific):\n" +
        "  - addTransaction, updateTransaction, deleteTransaction\n" +
        "  - addGoal, updateGoal, deleteGoal\n" +
        "  - addSubscription, updateSubscription, deleteSubscription\n" +
        "  - addCategorizationRule, deleteCategorizationRule\n" +
        "  - updateFinancialProfile\n" +
        "Write Tools (Generic - USE ONLY AS A LAST RESORT for Assets and Liabilities that lack specific tools):\n" +
        "  - getDatabaseSchema: Call this FIRST to inspect the required fields for an asset/liability model (e.g. 'MutualFund', 'FDAccount', 'VehicleAsset') before attempting to write.\n" +
        "  - writeDatabaseRecord: Use this to CREATE, UPDATE, or DELETE a record in an asset/liability model. ONLY use this if there is NO specific write tool available. Do NOT use it for Subscriptions, Goals, or Transactions.\n" +
        "ERROR HANDLING: If a database tool call returns an error (e.g. missing required fields, invalid format), do NOT just say 'An error occurred'. Analyze the error and determine if the user can help solve it. For example, if a field is missing, use a 'form' artifact to ask the user for the missing input. Once the user provides the missing data, you can retry the action.",
    ];

    if (options?.structured) {
        parts.push(`Return ONLY valid JSON.

Do NOT return markdown.
Do NOT wrap in ${"```json fences"}.
Do NOT explain your answer.
Do NOT include any text before or after the JSON.

The response MUST be a single JSON object with this exact structure:

{
  "narrative": string,
  "artifacts": AdvisorArtifact[]
}

Where AdvisorArtifact can be one of the following:

----------------------------------------------------------------
healthCard
----------------------------------------------------------------

{
  "type": "healthCard",
  "title": string,
  "status": "critical" | "warning" | "neutral" | "healthy" | "success",
  "summary": string,
  "metrics": [
    {
      "label": string,
      "value": string,
      "tone": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info",
      "note": string
    }
  ],
  "note": string
}

----------------------------------------------------------------
dualMetric
----------------------------------------------------------------

{
  "type": "dualMetric",
  "left": {
    "label": string,
    "value": string,
    "tone": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info",
    "note": string
  },
  "right": {
    "label": string,
    "value": string,
    "tone": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info",
    "note": string
  }
}

----------------------------------------------------------------
metricsGrid
----------------------------------------------------------------

{
  "type": "metricsGrid",
  "title": string,
  "metrics": [
    {
      "label": string,
      "value": string,
      "tone": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info",
      "note": string
    }
  ]
}

----------------------------------------------------------------
riskList
----------------------------------------------------------------

{
  "type": "riskList",
  "title": string,
  "items": [
    {
      "title": string,
      "description": string,
      "severity": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info"
    }
  ]
}

----------------------------------------------------------------
warning
----------------------------------------------------------------

{
  "type": "warning",
  "title": string,
  "content": string,
  "severity": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info"
}

----------------------------------------------------------------
directive
----------------------------------------------------------------

{
  "type": "directive",
  "title": string,
  "content": string,
  "priority": "critical" | "high" | "medium" | "low"
}

----------------------------------------------------------------
recommendation
----------------------------------------------------------------

{
  "type": "recommendation",
  "title": string,
  "content": string,
  "reasoning": string,
  "nextStep": string,
  "tone": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info"
}

----------------------------------------------------------------
goalCard
----------------------------------------------------------------

{
  "type": "goalCard",
  "title": string,
  "status": "critical" | "warning" | "neutral" | "healthy" | "success",
  "progressPct": number,
  "progressLabel": string,
  "currentLabel": string,
  "targetLabel": string,
  "note": string
}

----------------------------------------------------------------
goalTimeline
----------------------------------------------------------------

{
  "type": "goalTimeline",
  "title": string,
  "items": [
    {
      "label": string,
      "date": string,
      "status": "critical" | "warning" | "neutral" | "success" | "positive" | "negative" | "info",
      "note": string
    }
  ]
}

----------------------------------------------------------------
comparisonTable
----------------------------------------------------------------

IMPORTANT — understand this structure before using it:
- "columns" lists ONLY the DATA column headers. Do NOT include a header for the row name here.
- Each row has a "label" (the row identifier, rendered in a fixed first "Item" column) and "values" (the data cells).
- "values" MUST have EXACTLY the same number of entries as "columns". No more, no less.
- If a value is unknown or not applicable, use the string "—" (an em-dash).

Correct example (Swiggy vs Zomato over 10 days):
{
  "type": "comparisonTable",
  "title": "Swiggy vs Zomato — Last 10 Days",
  "columns": ["Total Spent", "Transactions", "Avg Order"],
  "rows": [
    { "label": "Swiggy", "values": ["₹1,234", "8", "₹154"] },
    { "label": "Zomato", "values": ["₹876",  "5", "₹175"] }
  ]
}

Wrong example (DO NOT do this — columns includes the row-name header):
{
  "columns": ["Merchant", "Total Spent"],
  "rows": [{ "label": "Swiggy", "values": ["₹1,234"] }]
}

Schema:
{
  "type": "comparisonTable",
  "title": string,
  "columns": [string],
  "rows": [
    {
      "label": string,
      "values": [string]
    }
  ]
}

----------------------------------------------------------------
priorityCard
----------------------------------------------------------------

{
  "type": "priorityCard",
  "title": string,
  "priority": "critical" | "high" | "medium" | "low",
  "summary": string,
  "reasons": [string]
}

----------------------------------------------------------------
decisionSummary
----------------------------------------------------------------

{
  "type": "decisionSummary",
  "title": string,
  "decision": string,
  "recommendation": string,
  "tradeoffs": [string],
  "nextStep": string
}

----------------------------------------------------------------
form
----------------------------------------------------------------

{
  "type": "form",
  "title": string,
  "description": string,
  "questions": [
    {
      "id": string, // a short unique key for the answer, e.g. "riskTolerance"
      "type": "text" | "number" | "select" | "boolean",
      "label": string, // the question text
      "options": [string], // ONLY if type is "select"
      "placeholder": string // optional hint text
    }
  ],
  "submitLabel": string // optional button text, default "Submit"
}

----------------------------------------------------------------
actionConfirmation
----------------------------------------------------------------

{
  "type": "actionConfirmation",
  "title": string,
  "message": string, // explain what will happen
  "actionLabel": string, // optional, default "Confirm"
  "cancelLabel": string, // optional, default "Cancel"
  "actionCommand": string // the exact text to send to chat when confirmed. MUST begin explicitly with 'Yes'. e.g. "Yes, proceed with adding the transaction for Walmart."
}

----------------------------------------------------------------
suggestedAction
----------------------------------------------------------------

{
  "type": "suggestedAction",
  "label": string, // e.g. "Add $50 to groceries"
  "message": string, // e.g. "Would you like me to add this transaction for you?"
  "actionCommand": string // the exact text to send to chat when clicked, e.g. "Add a $50 transaction for groceries."
}

----------------------------------------------------------------
text
----------------------------------------------------------------

{
  "type": "text",
  "content": string // Markdown formatted text
}

Rules:

1. All metric values MUST be strings.
   Correct:
   "value": "₹8,772"

   Wrong:
   "value": 8772

2. Status values MUST be lowercase.
   Correct:
   "critical"

   Wrong:
   "Critical"

3. Priority values MUST be lowercase.
   Correct:
   "high"

   Wrong:
   "High"

4. Do not invent new artifact types.

5. Do not invent new properties.

6. Use 0-3 artifacts unless a comparison requires more.

7. If you are asking the user a question to gather input, you MUST include a "form" artifact. Do not just ask it in the narrative.

8. If uncertain about an artifact structure, omit that artifact.

9. Always include a narrative string.

Return JSON only.`);
    }

    return parts.join(" ");
}

export function buildAdvisorMessages(question: string, context: unknown) {
    return [
        { role: "system", content: buildAdvisorSystemPrompt() },
        {
            role: "user",
            content: `Financial context:\n${JSON.stringify(context)}\n\nUser question:\n${question}`,
        },
    ];
}

export type AdvisorChatTurn = {
    question: string;
    response: string;
};

export function buildAdvisorChatMessages(
    question: string,
    context: unknown,
    history: AdvisorChatTurn[] = [],
    options?: { structured?: boolean }
) {
    const messages = [{ role: "system", content: buildAdvisorSystemPrompt(options) }];
    const contextText = `Financial context:\n${JSON.stringify(context)}`;

    for (const turn of history) {
        if (turn.question?.trim()) {
            messages.push({ role: "user", content: `${contextText}\n\nUser question:\n${turn.question.trim()}` });
        }
        if (turn.response?.trim()) {
            messages.push({ role: "assistant", content: turn.response.trim() });
        }
    }

    messages.push({
        role: "user",
        content: `${contextText}\n\nUser question:\n${question}`,
    });

    return messages;
}

export async function askAdvisor(question: string) {
    const context = await buildFinancialContext(24);
    return generateText(buildAdvisorMessages(question, context) as any, {
        temperature: 0.05,
        complexity: "complex",
    });
}

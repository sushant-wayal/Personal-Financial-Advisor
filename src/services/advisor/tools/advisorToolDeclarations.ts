/**
 * advisorToolDeclarations.ts
 *
 * Declarations for tools available to the Gemini AI advisor.
 */

export const ADVISOR_TOOL_DECLARATIONS = [
    {
        name: "queryTransactions",
        description: "Fetch a filtered, paginated list of transactions from the database.",
        parameters: {
            type: "object",
            properties: {
                dateFrom: { type: "string", description: "Start date YYYY-MM-DD" },
                dateTo: { type: "string", description: "End date YYYY-MM-DD" },
                dateRange: { type: "string", enum: ["today", "last7", "last30", "last90", "this_month", "last_month", "all"] },
                merchant: { type: "string" },
                category: { type: "string" },
                type: { type: "string", enum: ["income", "expense", "credit", "debit"] },
                amountMin: { type: "number" },
                amountMax: { type: "number" },
                sortBy: { type: "string", enum: ["date", "amount", "merchant"] },
                sortDir: { type: "string", enum: ["asc", "desc"] },
                page: { type: "number" },
                limit: { type: "number" },
            },
        },
    },
    {
        name: "aggregateTransactions",
        description: "Compute aggregated spending metrics grouped by category, merchant, month, or type.",
        parameters: {
            type: "object",
            properties: {
                groupBy: { type: "string", enum: ["category", "merchant", "month", "type", "paymentMethod", "bankName"] },
                metric: { type: "string", enum: ["sum", "avg", "count"] },
                dateFrom: { type: "string" },
                dateTo: { type: "string" },
                dateRange: { type: "string" },
                type: { type: "string" },
                limit: { type: "number" },
            },
        },
    },
    {
        name: "queryGoals",
        description: "Fetch all financial goals with original targetAmount, spentAmount (money already spent toward the goal), resultantTargetAmount (remaining target after spending), currentAmount (savings allocated toward resultantTargetAmount), remainingShortfall (funding gap left to save), status, and progress.",
        parameters: {
            type: "object",
            properties: {
                status: { type: "string" },
                priority: { type: "number" },
                limit: { type: "number" },
            },
        },
    },
    {
        name: "querySubscriptions",
        description: "Fetch active recurring subscriptions.",
        parameters: {
            type: "object",
            properties: {
                activeOnly: { type: "boolean" },
                limit: { type: "number" },
            },
        },
    },
    {
        name: "queryCategories",
        description: "Fetch all configured transaction category definitions.",
        parameters: { type: "object", properties: {} },
    },
    {
        name: "getFinancialProfile",
        description: "Fetch current financial profile summary.",
        parameters: { type: "object", properties: {} },
    },
    {
        name: "queryBudgets",
        description: "Fetch active category budget allocations.",
        parameters: { type: "object", properties: {} },
    },
    {
        name: "getInvestmentSuggestion",
        description: "Fetch current surplus and investment allocation suggestion.",
        parameters: { type: "object", properties: {} },
    },
    {
        name: "getInvestmentHistory",
        description: "Fetch historical recorded investment cycles, lifetime invested capital, and streak.",
        parameters: { type: "object", properties: {} },
    },
    {
        name: "queryMemories",
        description: "Search stored AI memory entries by tag or limit.",
        parameters: {
            type: "object",
            properties: {
                tag: { type: "string" },
                limit: { type: "number" },
            },
        },
    },
    {
        name: "queryInsights",
        description: "Fetch stored financial insights, optionally filtered by type.",
        parameters: {
            type: "object",
            properties: {
                type: { type: "string" },
                limit: { type: "number" },
            },
        },
    },
    {
        name: "addTransaction",
        description: "Add a new transaction. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                amount: { type: "number", description: "Positive transaction amount." },
                merchant: { type: "string", description: "Merchant name." },
                type: { type: "string", enum: ["INCOME", "EXPENSE", "CREDIT", "DEBIT", "SALARY", "REFUND", "TRANSFER", "SUBSCRIPTION"] },
                category: { type: "string", description: "Category name." },
                notes: { type: "string" },
                date: { type: "string", description: "Date in YYYY-MM-DD format." },
            },
            required: ["amount", "merchant", "type"],
        },
    },
    {
        name: "updateTransaction",
        description: "Update an existing transaction. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                id: { type: "string" },
                amount: { type: "number" },
                merchant: { type: "string" },
                type: { type: "string" },
                category: { type: "string" },
                notes: { type: "string" },
                date: { type: "string" },
            },
            required: ["id"],
        },
    },
    {
        name: "deleteTransaction",
        description: "Delete a transaction by ID. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
        },
    },
    {
        name: "addGoal",
        description: "Add a new financial goal. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                title: { type: "string" },
                targetAmount: { type: "number" },
                goalType: { type: "string" },
                targetDate: { type: "string", description: "YYYY-MM-DD" },
                priority: { type: "number" },
            },
            required: ["title", "targetAmount"],
        },
    },
    {
        name: "updateGoal",
        description: "Update an existing financial goal. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                id: { type: "string" },
                title: { type: "string" },
                targetAmount: { type: "number" },
                currentAmount: { type: "number" },
                status: { type: "string", enum: ["ACTIVE", "COMPLETED", "PAUSED"] },
                priority: { type: "number" },
            },
            required: ["id"],
        },
    },
    {
        name: "deleteGoal",
        description: "Delete a financial goal by ID. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
        },
    },
    {
        name: "addBudget",
        description: "Add a new category budget. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                categoryName: { type: "string" },
                monthlyLimit: { type: "number" },
                rollover: { type: "boolean" },
            },
            required: ["categoryName", "monthlyLimit"],
        },
    },
    {
        name: "updateBudget",
        description: "Update an existing category budget. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                id: { type: "string" },
                monthlyLimit: { type: "number" },
                rollover: { type: "boolean" },
            },
            required: ["id"],
        },
    },
    {
        name: "deleteBudget",
        description: "Delete a category budget by ID. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
        },
    },
    {
        name: "addSubscription",
        description: "Add a recurring subscription. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                merchant: { type: "string" },
                amount: { type: "number" },
                interval: { type: "string", enum: ["MONTHLY", "YEARLY", "WEEKLY", "QUARTERLY"] },
                nextCharge: { type: "string", description: "YYYY-MM-DD" },
                active: { type: "boolean" },
            },
            required: ["merchant", "amount", "interval"],
        },
    },
    {
        name: "updateSubscription",
        description: "Update an existing subscription. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                id: { type: "string" },
                merchant: { type: "string" },
                amount: { type: "number" },
                interval: { type: "string" },
                nextCharge: { type: "string" },
                active: { type: "boolean" },
            },
            required: ["id"],
        },
    },
    {
        name: "deleteSubscription",
        description: "Delete a subscription by ID. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
        },
    },
    {
        name: "updateFinancialProfile",
        description: "Update the user's financial profile. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                ownerName: { type: "string" },
                balance: { type: "number" },
                brokerBalance: { type: "number" },
                emergencyFundMonths: { type: "number" },
                currency: { type: "string" },
            },
        },
    },
    {
        name: "updateInvestmentAllocations",
        description: "Modify active investment cycle equity/debt/gold allocations. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                equity: { type: "number" },
                debt: { type: "number" },
                gold: { type: "number" },
            },
        },
    },
    {
        name: "markInvestmentCompleted",
        description: "Mark the active investment cycle as completed/invested. MUST ONLY BE CALLED AFTER EXPLICIT USER CONFIRMATION.",
        parameters: {
            type: "object",
            properties: {
                notes: { type: "string" },
            },
        },
    },
];

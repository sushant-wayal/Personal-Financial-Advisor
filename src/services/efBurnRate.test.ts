import { describe, it, expect } from "vitest";
import { buildRollingMonthSlices, computeEfBurnFromData, type EfTransactionInput } from "./efBurnRate";
import {
    DEFAULT_ESSENTIAL_EF_CATEGORIES,
    DEFAULT_NORMALIZED_EF_CATEGORIES,
    normalizeCategoryList,
} from "./efOverrides";

function makeRefScenario(now: Date): EfTransactionInput[] {
    const txs: EfTransactionInput[] = [];

    // 1. Family support: ₹10,000 weekly via bank TRANSFER (must NOT be dropped as self-transfer!)
    for (let w = 0; w < 26; w++) {
        txs.push({
            id: `fam-${w}`,
            amount: 10000,
            merchant: "Parents Family Support",
            timestamp: new Date(now.getTime() - (w * 7 + 1) * 24 * 60 * 60 * 1000),
            type: "TRANSFER",
            transactionType: "TRANSFER",
            category: { name: "Family Support" },
        });
    }

    // 2. Flat rent ₹20,000 monthly + Maid ₹1,800 monthly for last 6 months
    for (let m = 0; m < 6; m++) {
        const rentDay = new Date(now.getFullYear(), now.getMonth() - m, 1, 10, 0, 0);
        const maidDay = new Date(now.getFullYear(), now.getMonth() - m, 3, 10, 0, 0);
        txs.push({
            id: `rent-${m}`,
            amount: 20000,
            merchant: "Koramangala Landlord",
            timestamp: rentDay,
            type: "TRANSFER",
            transactionType: "TRANSFER",
            category: { name: "Rent" },
        });
        txs.push({
            id: `maid-${m}`,
            amount: 1800,
            merchant: "Maid Sunita",
            timestamp: maidDay,
            type: "DEBIT",
            transactionType: "DEBIT",
            category: { name: "Maid" },
        });
    }

    // 3. Normal variable expenses totaling ₹14,500 in each of the 6 rolling slices
    const slices = buildRollingMonthSlices(now, 6);
    slices.forEach((slice, idx) => {
        const mid = new Date(slice.start.getTime() + 5 * 24 * 60 * 60 * 1000);
        txs.push(
            {
                id: `groc-${idx}`,
                amount: 6000,
                merchant: "Blinkit",
                timestamp: mid,
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Groceries" },
            },
            {
                id: `food-${idx}`,
                amount: 4500,
                merchant: "Swiggy",
                timestamp: new Date(mid.getTime() + 2 * 24 * 60 * 60 * 1000),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Food" },
            },
            {
                id: `trans-${idx}`,
                amount: 2000,
                merchant: "Uber",
                timestamp: new Date(mid.getTime() + 4 * 24 * 60 * 60 * 1000),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Transport" },
            },
            {
                id: `shop-${idx}`,
                amount: 2000,
                merchant: "Amazon",
                timestamp: new Date(mid.getTime() + 6 * 24 * 60 * 60 * 1000),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Shopping" },
            },
        );
    });

    return txs;
}

describe("efBurnRate engine", () => {
    it("builds daily-rolling 6-month slices including ongoing month and dropping 6th-back trailing days", () => {
        const dec15 = new Date(2026, 11, 15, 21, 0, 0);
        const slices = buildRollingMonthSlices(dec15, 6);
        expect(slices).toHaveLength(6);
        // Oldest slice starts Jun 16 (drops Jun 1..15!)
        expect(slices[0].start).toEqual(new Date(2026, 5, 16, 0, 0, 0, 0));
        // Latest slice ends Dec 16 00:00 (includes all of Dec 1..15!)
        expect(slices[5].start).toEqual(new Date(2026, 10, 16, 0, 0, 0, 0));
        expect(slices[5].end).toEqual(new Date(2026, 11, 16, 0, 0, 0, 0));

        // Advances daily on Dec 16
        const dec16 = new Date(2026, 11, 16, 9, 0, 0);
        const nextSlices = buildRollingMonthSlices(dec16, 6);
        expect(nextSlices[0].start).toEqual(new Date(2026, 5, 17, 0, 0, 0, 0));
        expect(nextSlices[5].end).toEqual(new Date(2026, 11, 17, 0, 0, 0, 0));

        // Handles Mar 31 -> Feb 28 clamping safely
        const mar31 = new Date(2026, 2, 31, 12, 0, 0);
        const marSlices = buildRollingMonthSlices(mar31, 6);
        expect(marSlices[5].start).toEqual(new Date(2026, 2, 1, 0, 0, 0, 0)); // Mar 1..Mar 31
    });

    it("Scenario 1 & Personal Validation: produces ~₹79,633 burn and ₹4,77,798 EF target despite relocation/deposit/goal/MF noise", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const baseTxs = makeRefScenario(now);

        // Add distortion noise that inflated old 90d burn to ~₹1.15L/mo:
        const noiseTxs: EfTransactionInput[] = [
            // Scenario 2: ₹50,000 refundable security deposit
            {
                id: "sec-dep",
                amount: 50000,
                merchant: "New Landlord Deposit",
                timestamp: new Date(2026, 10, 20),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Rent" },
            },
            // Scenario 3: ₹40,000 goal-linked laptop purchase
            {
                id: "goal-laptop",
                amount: 40000,
                merchant: "Apple India",
                timestamp: new Date(2026, 10, 10),
                type: "DEBIT",
                transactionType: "DEBIT",
                goalId: "goal-laptop-1",
                category: { name: "Shopping" },
            },
            // Scenario 4: ₹25,000 mutual fund investment
            {
                id: "mf-sip",
                amount: 25000,
                merchant: "Groww SIP",
                timestamp: new Date(2026, 11, 5),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Investment" },
            },
            // Relocation packers & movers
            {
                id: "reloc-1",
                amount: 18000,
                merchant: "Agarwal Packers",
                timestamp: new Date(2026, 10, 22),
                type: "DEBIT",
                transactionType: "DEBIT",
                notes: "Relocation shifting charges",
                category: { name: "Transport" },
            },
        ];

        const res = computeEfBurnFromData({
            transactions: [...baseTxs, ...noiseTxs],
            earliestTxDate: new Date(2026, 4, 1),
            subscriptions: [],
            receivables: [
                {
                    id: "rec-1",
                    name: "Flat Security Deposit",
                    principalAmount: 50000,
                    setupDate: new Date(2026, 10, 20),
                    category: "SECURITY_DEPOSIT",
                },
            ],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });

        expect(res.recurringMonthlyCommitments).toBe(65133);
        expect(res.normalizedVariableMonthlyExpenses).toBe(14500);
        expect(res.normalizedBurnRate).toBe(79633);
        expect(res.normalizedBurnRate * 6).toBe(477798);
        expect(res.actualMonthlySpendingReference).toBeGreaterThan(100000);
        expect(res.confidence.level).toBe("HIGH");

        // Essential burn includes recurring (65,133) + essential Groceries (6,000), excluding Food/Transport/Shopping
        expect(res.essentialMonthlyBurnRate).toBe(71133);
    });

    it("Scenario 5: keeps large legitimate purchases unless explicitly excluded", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const slices = buildRollingMonthSlices(now, 6);
        const txs: EfTransactionInput[] = slices.map((s, idx) => ({
            id: `g-${idx}`,
            amount: idx === 2 ? 18000 : 12000, // Large ₹18k legitimate grocery run in one month
            merchant: "DMart",
            timestamp: new Date(s.start.getTime() + 4 * 24 * 60 * 60 * 1000),
            type: "DEBIT",
            transactionType: "DEBIT",
            category: { name: "Groceries" },
        }));

        const res = computeEfBurnFromData({
            transactions: txs,
            earliestTxDate: new Date(2026, 4, 1),
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });

        // Not dropped solely by amount; trimmed mean over [12k, 12k, 12k, 12k, 12k, 18k] -> 12k
        expect(res.excludedSummary).toHaveLength(0);
        expect(res.normalizedVariableMonthlyExpenses).toBe(12000);
    });

    it("Scenario 8: handles insufficient / missing historical data with fallback and LOW/MEDIUM confidence", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const emptyRes = computeEfBurnFromData({
            transactions: [],
            earliestTxDate: null,
            subscriptions: [{ id: "sub-1", merchant: "Rent", amount: 20000, interval: "monthly", active: true }],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            profileMonthlyExpenses: 35000,
            now,
        });

        expect(emptyRes.confidence.level).toBe("LOW");
        expect(emptyRes.confidence.fallbackUsed).toBe(true);
        expect(emptyRes.recurringMonthlyCommitments).toBe(20000);
        expect(emptyRes.normalizedVariableMonthlyExpenses).toBe(15000);
        expect(emptyRes.normalizedBurnRate).toBe(35000);
    });

    it("Scenario 9: nets refunds and reversals without turning burn rate negative", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const slices = buildRollingMonthSlices(now, 6);
        const txs: EfTransactionInput[] = [
            {
                id: "buy-1",
                amount: 4000,
                merchant: "Amazon",
                timestamp: new Date(slices[5].start.getTime() + 2 * 24 * 60 * 60 * 1000),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Shopping" },
            },
            {
                id: "ref-1",
                amount: 4000,
                merchant: "Amazon",
                timestamp: new Date(slices[5].start.getTime() + 4 * 24 * 60 * 60 * 1000),
                type: "REFUND",
                transactionType: "REFUND",
                category: { name: "Refund" },
            },
            // Unmatched larger refund should clamp slice at 0
            {
                id: "ref-extra",
                amount: 10000,
                merchant: "Flipkart",
                timestamp: new Date(slices[5].start.getTime() + 5 * 24 * 60 * 60 * 1000),
                type: "REFUND",
                transactionType: "REFUND",
                category: { name: "Refund" },
            },
        ];

        const res = computeEfBurnFromData({
            transactions: txs,
            earliestTxDate: new Date(2026, 4, 1),
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });

        expect(res.normalizedBurnRate).toBe(0);
    });

    it("Scenario 11 & 12: honors goal attachment changes, manual overrides, and collapses duplicate charges within 2 minutes", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const slices = buildRollingMonthSlices(now, 6);
        const ts = new Date(slices[5].start.getTime() + 3 * 24 * 60 * 60 * 1000);

        const txs: EfTransactionInput[] = [
            {
                id: "dup-1",
                amount: 3000,
                merchant: "Swiggy",
                timestamp: ts,
                type: "DEBIT",
                transactionType: "DEBIT",
                source: "email",
                category: { name: "Food" },
            },
            {
                id: "dup-2",
                amount: 3000,
                merchant: "Swiggy",
                timestamp: new Date(ts.getTime() + 45 * 1000), // 45s later -> duplicate
                type: "DEBIT",
                transactionType: "DEBIT",
                source: "email",
                category: { name: "Food" },
            },
            {
                id: "goal-toggle",
                amount: 15000,
                merchant: "MakeMyTrip",
                timestamp: new Date(ts.getTime() + 24 * 60 * 60 * 1000),
                type: "DEBIT",
                transactionType: "DEBIT",
                goalId: "vacation-1",
                category: { name: "Travel" },
            },
        ];

        const withGoal = computeEfBurnFromData({
            transactions: txs,
            earliestTxDate: new Date(2026, 10, 15),
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });

        // Duplicate 3k collapsed (leaving 3k), 15k goal excluded -> only 3k included
        expect(withGoal.normalizedBurnRate).toBe(3000);
        expect(withGoal.excludedSummary.find((e) => e.reason === "DUPLICATE")?.totalAmount).toBe(3000);
        expect(withGoal.excludedSummary.find((e) => e.reason === "GOAL_LINKED")?.totalAmount).toBe(15000);

        // Removing goalId includes the 15k transaction
        const withoutGoal = computeEfBurnFromData({
            transactions: txs.map((t) => (t.id === "goal-toggle" ? { ...t, goalId: null } : t)),
            earliestTxDate: new Date(2026, 10, 15),
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });
        expect(withoutGoal.normalizedBurnRate).toBe(18000);
    });

    it("supports configurable normalized and essential categories", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const baseTxs = makeRefScenario(now);

        // 1. Remove Food & Shopping from normalized; add Transport to essential; remove Family Support from essential
        const customized = computeEfBurnFromData({
            transactions: baseTxs,
            earliestTxDate: new Date(2026, 4, 1),
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            burnConfig: {
                normalizedCategories: DEFAULT_NORMALIZED_EF_CATEGORIES.filter(
                    (c) => c !== "Food" && c !== "Shopping",
                ),
                essentialCategories: [
                    ...DEFAULT_ESSENTIAL_EF_CATEGORIES.filter((c) => c !== "Family Support"),
                    "Transport",
                ],
                customized: true,
            },
            now,
        });
        // Recurring 65,133 + variable (Groceries 6k + Transport 2k) = 73,133
        expect(customized.normalizedBurnRate).toBe(73133);
        // Essential: Rent 20k + Maid 1,800 + Groceries 6k + Transport 2k = 29,800 (Family Support excluded)
        expect(customized.essentialMonthlyBurnRate).toBe(29800);
        expect(customized.excludedSummary.find((e) => e.reason === "CATEGORY_EXCLUDED")?.count).toBe(12);

        // 2. Opt in Investment (even with Groww SIP merchant) + custom category "Pet Care"
        const slices = buildRollingMonthSlices(now, 6);
        const day = new Date(slices[5].start.getTime() + 2 * 24 * 60 * 60 * 1000);
        const optedIn = computeEfBurnFromData({
            transactions: [
                {
                    id: "inv-1",
                    amount: 10000,
                    merchant: "Groww SIP",
                    timestamp: day,
                    type: "DEBIT",
                    transactionType: "DEBIT",
                    category: { name: "Investment" },
                },
                {
                    id: "pet-1",
                    amount: 3000,
                    merchant: "Heads Up For Tails",
                    timestamp: new Date(day.getTime() + 24 * 60 * 60 * 1000),
                    type: "DEBIT",
                    transactionType: "DEBIT",
                    category: { name: "Pet Care" },
                },
                {
                    id: "groc-1",
                    amount: 5000,
                    merchant: "Blinkit",
                    timestamp: new Date(day.getTime() + 2 * 24 * 60 * 60 * 1000),
                    type: "DEBIT",
                    transactionType: "DEBIT",
                    category: { name: "Groceries" },
                },
            ],
            earliestTxDate: slices[5].start,
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            burnConfig: {
                normalizedCategories: [...DEFAULT_NORMALIZED_EF_CATEGORIES, "Investment", "pet care"],
                essentialCategories: [...DEFAULT_ESSENTIAL_EF_CATEGORIES, "Investment"],
                customized: true,
            },
            now,
        });
        expect(optedIn.normalizedBurnRate).toBe(18000); // 10k Investment + 3k Pet Care + 5k Groceries
        expect(optedIn.essentialMonthlyBurnRate).toBe(15000); // 10k Investment + 5k Groceries

        // 3. Default (non-customized) mode still keeps custom DB categories like "Fitness" in normalized burn
        const defaultWithCustomDb = computeEfBurnFromData({
            transactions: [
                {
                    id: "fit-1",
                    amount: 2500,
                    merchant: "Cult Fit",
                    timestamp: day,
                    type: "DEBIT",
                    transactionType: "DEBIT",
                    category: { name: "Fitness" },
                },
            ],
            earliestTxDate: slices[5].start,
            subscriptions: [],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });
        expect(defaultWithCustomDb.normalizedBurnRate).toBe(2500);
        expect(defaultWithCustomDb.essentialMonthlyBurnRate).toBe(0);

        // 4. Normalize helper deduplicates case-insensitively and cleans input
        expect(normalizeCategoryList([" food ", "FOOD", "Pet   Care", "", 42, null])).toEqual([
            "food",
            "Pet Care",
        ]);
    });

    it("respects Refund and Subscription category toggles independently for normalized and essential EF", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const slices = buildRollingMonthSlices(now, 6);
        const day = new Date(slices[5].start.getTime() + 3 * 24 * 60 * 60 * 1000);

        const txs: EfTransactionInput[] = [
            {
                id: "groc-1",
                amount: 4000,
                merchant: "Blinkit",
                timestamp: day,
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Groceries" },
            },
            {
                id: "ref-1",
                amount: 4000,
                merchant: "Blinkit",
                timestamp: new Date(day.getTime() + 2 * 24 * 60 * 60 * 1000),
                type: "REFUND",
                transactionType: "REFUND",
                category: { name: "Refund" },
            },
        ];
        const subs = [{ id: "sub-1", merchant: "Netflix", amount: 500, interval: "monthly", active: true }];

        // Refund disabled in normalized -> debit stays 4000; Subscription excluded from essential only
        const refundDisabled = computeEfBurnFromData({
            transactions: txs,
            earliestTxDate: slices[5].start,
            subscriptions: subs,
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            burnConfig: {
                normalizedCategories: ["Groceries", "Subscription"],
                essentialCategories: ["Groceries"],
                customized: true,
            },
            now,
        });
        expect(refundDisabled.normalizedBurnRate).toBe(4500);
        expect(refundDisabled.essentialMonthlyBurnRate).toBe(4000);

        // Refund enabled in normalized only (not essential) + Subscription removed from normalized
        const refundNormOnly = computeEfBurnFromData({
            transactions: txs,
            earliestTxDate: slices[5].start,
            subscriptions: subs,
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            burnConfig: {
                normalizedCategories: ["Groceries", "Refund"],
                essentialCategories: ["Groceries"],
                customized: true,
            },
            now,
        });
        expect(refundNormOnly.normalizedBurnRate).toBe(0);
        expect(refundNormOnly.essentialMonthlyBurnRate).toBe(4000);
    });

    it("does not double-count historical PG rent in variable spend when a confirmed Flat Rent subscription is active", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const slices = buildRollingMonthSlices(now, 6);
        const txs: EfTransactionInput[] = [];

        // 4 earlier months of PG rent (different merchant name)
        for (let i = 0; i < 4; i++) {
            txs.push({
                id: `pg-${i}`,
                amount: 12000,
                merchant: "Old PG Stay",
                timestamp: new Date(slices[i].start.getTime() + 2 * 24 * 60 * 60 * 1000),
                type: "TRANSFER",
                transactionType: "TRANSFER",
                category: { name: "Rent" },
            });
        }
        // Last month moved to flat; only 1 renamed tx matches the subscription merchant
        txs.push({
            id: "flat-1",
            amount: 20000,
            merchant: "Flat Rent",
            timestamp: new Date(slices[5].start.getTime() + 2 * 24 * 60 * 60 * 1000),
            type: "TRANSFER",
            transactionType: "TRANSFER",
            category: { name: "Rent" },
        });
        // Variable groceries ₹5,000 in every slice
        slices.forEach((s, idx) => {
            txs.push({
                id: `groc-${idx}`,
                amount: 5000,
                merchant: "Blinkit",
                timestamp: new Date(s.start.getTime() + 5 * 24 * 60 * 60 * 1000),
                type: "DEBIT",
                transactionType: "DEBIT",
                category: { name: "Groceries" },
            });
        });

        const res = computeEfBurnFromData({
            transactions: txs,
            earliestTxDate: new Date(2026, 4, 1),
            subscriptions: [{ id: "sub-flat", merchant: "Flat Rent", amount: 20000, interval: "monthly", active: true }],
            receivables: [],
            budgets: [],
            txOverrides: {},
            subPrefs: {},
            now,
        });

        expect(res.recurringMonthlyCommitments).toBe(20000);
        expect(res.normalizedVariableMonthlyExpenses).toBe(5000);
        expect(res.normalizedBurnRate).toBe(25000);
        expect(res.variableCategoryBreakdown.find((c) => c.category.toLowerCase() === "rent")).toBeUndefined();
    });
});

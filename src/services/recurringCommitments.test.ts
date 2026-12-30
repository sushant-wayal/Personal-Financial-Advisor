import { describe, it, expect } from "vitest";
import {
    buildRecurringCommitments,
    normalizeInterval,
    resolveCommitmentAmount,
    toMonthlyEquivalent,
} from "./recurringCommitments";

describe("recurringCommitments", () => {
    it("normalizes intervals and computes accurate monthly equivalents", () => {
        expect(normalizeInterval("WEEK")).toBe("weekly");
        expect(normalizeInterval("biweekly")).toBe("biweekly");
        expect(normalizeInterval("yearly")).toBe("annual");

        expect(Math.round(toMonthlyEquivalent(10000, "weekly"))).toBe(43333);
        expect(Math.round(toMonthlyEquivalent(5000, "biweekly"))).toBe(10833);
        expect(toMonthlyEquivalent(20000, "monthly")).toBe(20000);
        expect(toMonthlyEquivalent(9000, "quarterly")).toBe(3000);
        expect(toMonthlyEquivalent(12000, "annual")).toBe(1000);
    });

    it("detects weekly family support, monthly rent, and maid salary without double counting", () => {
        const now = new Date(2026, 11, 1, 21, 0, 0); // Dec 1, 2026
        const txs = [];

        // 24 weekly family support transfers of ₹10,000
        for (let w = 0; w < 24; w++) {
            const d = new Date(now.getTime() - (w * 7 + 2) * 24 * 60 * 60 * 1000);
            txs.push({
                id: `fam-${w}`,
                amount: 10000,
                merchant: "Parents Support",
                timestamp: d,
                categoryName: "Family Support",
            });
        }

        // 6 monthly flat rent transfers of ₹20,000
        for (let m = 0; m < 6; m++) {
            txs.push({
                id: `rent-${m}`,
                amount: 20000,
                merchant: "Flat Landlord",
                timestamp: new Date(2026, 11 - m, 1, 10, 0, 0),
                categoryName: "Rent",
            });
        }

        // 6 monthly maid salary transfers of ₹1,800
        for (let m = 0; m < 6; m++) {
            txs.push({
                id: `maid-${m}`,
                amount: 1800,
                merchant: "Sunita Maid",
                timestamp: new Date(2026, 11 - m, 3, 10, 0, 0),
                categoryName: "Maid",
            });
        }

        const res = buildRecurringCommitments({
            transactions: txs,
            subscriptions: [],
            subPrefs: {},
            now,
        });

        expect(res.commitments).toHaveLength(3);
        const totalMonthly = Math.round(res.commitments.reduce((s, c) => s + c.monthlyEquivalent, 0));
        expect(totalMonthly).toBe(65133); // 43,333 + 20,000 + 1,800
        expect(res.matchedTxIds.size).toBe(36);
    });

    it("uses latest amount when recurring rent steps up from 18k to 20k", () => {
        const now = new Date(2026, 11, 15, 12, 0, 0);
        const txs = [
            { id: "r0", amount: 20000, merchant: "Landlord", timestamp: new Date(2026, 11, 1), categoryName: "Rent" },
            { id: "r1", amount: 20000, merchant: "Landlord", timestamp: new Date(2026, 10, 1), categoryName: "Rent" },
            { id: "r2", amount: 18000, merchant: "Landlord", timestamp: new Date(2026, 9, 1), categoryName: "Rent" },
            { id: "r3", amount: 18000, merchant: "Landlord", timestamp: new Date(2026, 8, 1), categoryName: "Rent" },
        ];

        const res = buildRecurringCommitments({ transactions: txs, subscriptions: [], subPrefs: {}, now });
        expect(res.commitments).toHaveLength(1);
        expect(res.commitments[0].amount).toBe(20000);
        expect(resolveCommitmentAmount([20000, 18000, 18000], "LATEST", true)).toBe(20000);
        expect(resolveCommitmentAmount([1600, 1400, 1500], "MEDIAN", false)).toBe(1500);
    });

    it("retires older overlapping rent when a newer landlord rent is active", () => {
        const now = new Date(2026, 11, 20, 12, 0, 0);
        const txs = [
            // New landlord paid Nov 15 & Dec 15
            { id: "new-2", amount: 20000, merchant: "New Landlord", timestamp: new Date(2026, 11, 15), categoryName: "Rent" },
            { id: "new-1", amount: 20000, merchant: "New Landlord", timestamp: new Date(2026, 10, 15), categoryName: "Rent" },
            // Old landlord paid Sep 1, Oct 1, Nov 1 (still within 53 days of Dec 20, but superseded!)
            { id: "old-3", amount: 18000, merchant: "Old Landlord", timestamp: new Date(2026, 10, 1), categoryName: "Rent" },
            { id: "old-2", amount: 18000, merchant: "Old Landlord", timestamp: new Date(2026, 9, 1), categoryName: "Rent" },
            { id: "old-1", amount: 18000, merchant: "Old Landlord", timestamp: new Date(2026, 8, 1), categoryName: "Rent" },
        ];

        const res = buildRecurringCommitments({ transactions: txs, subscriptions: [], subPrefs: {}, now });
        expect(res.commitments).toHaveLength(1);
        expect(res.commitments[0].merchant).toBe("New Landlord");
        expect(res.commitments[0].amount).toBe(20000);
        expect(res.supersededCommitments).toHaveLength(1);
    });

    it("supersedes detected PG rent when a confirmed Flat Rent subscription exists and covers unmatched Rent txs", () => {
        const now = new Date(2026, 11, 20, 12, 0, 0);
        const txs = [
            // Renamed flat rent tx matching confirmed subscription
            { id: "flat-2", amount: 20000, merchant: "Flat Rent", timestamp: new Date(2026, 11, 5), categoryName: "Rent" },
            // Older un-renamed flat rent tx
            { id: "flat-1", amount: 20000, merchant: "Old Flat Landlord", timestamp: new Date(2026, 10, 5), categoryName: "Rent" },
            // Historical PG rent txs (even if previously marked INCLUDE_VARIABLE via "Keep Normal")
            { id: "pg-3", amount: 11000, merchant: "Stanza PG", timestamp: new Date(2026, 9, 5), categoryName: "Rent", efClassification: "INCLUDE_VARIABLE" },
            { id: "pg-2", amount: 11000, merchant: "Stanza PG", timestamp: new Date(2026, 8, 5), categoryName: "Rent", efClassification: "INCLUDE_VARIABLE" },
            { id: "pg-1", amount: 11000, merchant: "Stanza PG", timestamp: new Date(2026, 7, 5), categoryName: "Rent" },
            // Explicit variable override during the active lease period stays uncovered
            { id: "var-rent", amount: 3000, merchant: "Guest House", timestamp: new Date(2026, 11, 10), categoryName: "Rent", efClassification: "INCLUDE_VARIABLE" },
            // Non-rent transaction stays uncovered
            { id: "food-1", amount: 500, merchant: "Swiggy", timestamp: new Date(2026, 11, 12), categoryName: "Food" },
        ];

        const res = buildRecurringCommitments({
            transactions: txs,
            subscriptions: [{ id: "sub-flat", merchant: "Flat Rent", amount: 20000, interval: "monthly", active: true }],
            subPrefs: {},
            now,
        });

        expect(res.commitments).toHaveLength(1);
        expect(res.commitments[0].source).toBe("confirmed");
        expect(res.commitments[0].category).toBe("Rent");
        expect(res.matchedTxIds.has("flat-2")).toBe(true);
        expect(res.matchedTxIds.has("flat-1")).toBe(true);
        expect(res.matchedTxIds.has("pg-3")).toBe(true);
        expect(res.matchedTxIds.has("pg-2")).toBe(true);
        expect(res.matchedTxIds.has("pg-1")).toBe(true);
        expect(res.matchedTxIds.has("var-rent")).toBe(false);
        expect(res.matchedTxIds.has("food-1")).toBe(false);
    });

    it("infers Rent category for renamed subscription with no matching merchant txs", () => {
        const now = new Date(2026, 11, 20, 12, 0, 0);
        const txs = [
            { id: "pg-1", amount: 12000, merchant: "Colive PG", timestamp: new Date(2026, 10, 5), categoryName: "Rent" },
            { id: "pg-2", amount: 12000, merchant: "Colive PG", timestamp: new Date(2026, 9, 5), categoryName: "Rent" },
        ];

        const res = buildRecurringCommitments({
            transactions: txs,
            subscriptions: [{ id: "sub-flat", merchant: "House Rent", amount: 20000, interval: "monthly", active: true }],
            subPrefs: {},
            now,
        });

        expect(res.commitments).toHaveLength(1);
        expect(res.commitments[0].category).toBe("Rent");
        expect(res.commitments[0].isEssential).toBe(true);
        expect(res.matchedTxIds.has("pg-1")).toBe(true);
        expect(res.matchedTxIds.has("pg-2")).toBe(true);
    });
});

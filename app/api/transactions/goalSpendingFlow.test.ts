import { describe, it, expect, vi, beforeEach } from "vitest";

type FakeGoal = { id: string; title: string; spentAmount: number };
type FakeTx = {
    id: string;
    amount: number;
    merchant: string;
    categoryId: string | null;
    paymentMethod: string | null;
    bankName: string | null;
    timestamp: Date;
    source: string;
    transactionType: string;
    type: string;
    goalId: string | null;
    notes: string | null;
    confidence: number;
    rawText: string;
    raw: string;
    isClubbed: boolean;
    clubbedSourceIds: string;
    clubbedSources: string;
};

const state = vi.hoisted(() => ({
    goals: [] as FakeGoal[],
    transactions: [] as FakeTx[],
    balance: 100000,
    nextTxSeq: 1,
}));

const mockPrisma = vi.hoisted(() => {
    const filterRows = (rows: FakeTx[], where?: Record<string, any>): FakeTx[] => {
        if (!where) return rows;
        return rows.filter((row: FakeTx) => {
            if (where.id?.in && !where.id.in.includes(row.id)) return false;
            if (typeof where.id === "string" && row.id !== where.id) return false;
            if (where.goalId?.in && (!row.goalId || !where.goalId.in.includes(row.goalId))) return false;
            if (where.goalId?.not === null && row.goalId === null) return false;
            if (where.AND && Array.isArray(where.AND)) {
                return where.AND.every((clause: Record<string, any>) => filterRows([row], clause).length === 1);
            }
            if (where.OR && Array.isArray(where.OR)) {
                return where.OR.some((clause: Record<string, any>) => {
                    if (clause.transactionType?.in) return clause.transactionType.in.includes(row.transactionType);
                    if (clause.type?.in) return clause.type.in.includes(row.type);
                    return false;
                });
            }
            return true;
        });
    };

    const client: any = {
        goal: {
            findMany: vi.fn(async ({ where }: { where?: { id?: { in?: string[] } } } = {}) => {
                const ids = where?.id?.in;
                return state.goals
                    .filter((g) => !ids || ids.includes(g.id))
                    .map((g) => ({ ...g }));
            }),
            findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
                const found = state.goals.find((g) => g.id === where.id);
                return found ? { ...found } : null;
            }),
            update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeGoal> }) => {
                const goal = state.goals.find((g) => g.id === where.id);
                if (!goal) throw new Error(`Goal ${where.id} not found`);
                Object.assign(goal, data);
                return { ...goal };
            }),
            updateMany: vi.fn(async ({ data }: { data: Partial<FakeGoal> }) => {
                for (const g of state.goals) Object.assign(g, data);
                return { count: state.goals.length };
            }),
        },
        transaction: {
            findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
                const found = state.transactions.find((t) => t.id === where.id);
                return found ? { ...found } : null;
            }),
            findMany: vi.fn(async ({ where, include }: { where?: Record<string, any>; include?: Record<string, any> } = {}) => {
                return filterRows(state.transactions, where).map((row) => ({
                    ...row,
                    ...(include?.category ? { category: row.categoryId ? { id: row.categoryId, name: "Shopping" } : null } : {}),
                    ...(include?.goal ? { goal: row.goalId ? state.goals.find((g) => g.id === row.goalId) ?? null : null } : {}),
                }));
            }),
            create: vi.fn(async ({ data, include }: { data: Partial<FakeTx>; include?: Record<string, any> }) => {
                const created: FakeTx = {
                    id: `tx_${state.nextTxSeq++}`,
                    amount: data.amount ?? 0,
                    merchant: data.merchant ?? "Unknown",
                    categoryId: data.categoryId ?? null,
                    paymentMethod: data.paymentMethod ?? null,
                    bankName: data.bankName ?? null,
                    timestamp: data.timestamp ? new Date(data.timestamp) : new Date(),
                    source: data.source ?? "manual",
                    transactionType: data.transactionType ?? "OTHER",
                    type: data.type ?? "OTHER",
                    goalId: data.goalId ?? null,
                    notes: data.notes ?? null,
                    confidence: data.confidence ?? 1,
                    rawText: data.rawText ?? "",
                    raw: data.raw ?? "",
                    isClubbed: data.isClubbed ?? false,
                    clubbedSourceIds: data.clubbedSourceIds ?? "[]",
                    clubbedSources: data.clubbedSources ?? "[]",
                };
                state.transactions.push(created);
                return {
                    ...created,
                    ...(include?.category ? { category: created.categoryId ? { id: created.categoryId, name: "Shopping" } : null } : {}),
                    ...(include?.goal ? { goal: created.goalId ? state.goals.find((g) => g.id === created.goalId) ?? null : null } : {}),
                };
            }),
            update: vi.fn(async ({ where, data, include }: { where: { id: string }; data: Partial<FakeTx>; include?: Record<string, any> }) => {
                const tx = state.transactions.find((t) => t.id === where.id);
                if (!tx) throw new Error(`Tx ${where.id} not found`);
                for (const [k, v] of Object.entries(data)) {
                    if (v !== undefined) (tx as Record<string, unknown>)[k] = v;
                }
                return {
                    ...tx,
                    ...(include?.category ? { category: tx.categoryId ? { id: tx.categoryId, name: "Shopping" } : null } : {}),
                    ...(include?.goal ? { goal: tx.goalId ? state.goals.find((g) => g.id === tx.goalId) ?? null : null } : {}),
                };
            }),
            delete: vi.fn(async ({ where }: { where: { id: string } }) => {
                const idx = state.transactions.findIndex((t) => t.id === where.id);
                if (idx === -1) throw new Error(`Tx ${where.id} not found`);
                const [removed] = state.transactions.splice(idx, 1);
                return removed;
            }),
            deleteMany: vi.fn(async ({ where }: { where?: { id?: { in?: string[] } } } = {}) => {
                const ids = where?.id?.in;
                const before = state.transactions.length;
                state.transactions = ids ? state.transactions.filter((t) => !ids.includes(t.id)) : [];
                return { count: before - state.transactions.length };
            }),
            aggregate: vi.fn(async ({ where }: { where?: Record<string, any> } = {}) => {
                const matched = filterRows(state.transactions, where);
                const sum = matched.reduce((acc, row) => acc + row.amount, 0);
                return { _sum: { amount: sum } };
            }),
        },
        financialProfile: {
            update: vi.fn(async ({ data }: { data: { balance?: { increment?: number } } }) => {
                state.balance += data.balance?.increment ?? 0;
                return { id: "default", balance: state.balance };
            }),
        },
        $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(client)),
    };
    return client;
});

vi.mock("@/src/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/src/services/categorizer", () => ({
    findOrCreateCategory: vi.fn(async (name: string) => ({ id: `cat_${name.toLowerCase()}`, name })),
    teachMerchantCategory: vi.fn(async () => undefined),
}));
vi.mock("@/src/services/efOverrides", () => ({
    removeEfTxOverrides: vi.fn(async () => undefined),
    setEfTxOverride: vi.fn(async () => undefined),
}));

import { PATCH, DELETE } from "./[id]/route";
import { DELETE as BULK_DELETE } from "./bulk/route";
import { POST as CLUB } from "./club/route";
import { POST as SEPARATE } from "./club/[id]/separate/route";

function seedTx(overrides: Partial<FakeTx> = {}): FakeTx {
    const tx: FakeTx = {
        id: overrides.id ?? `tx_${state.nextTxSeq++}`,
        amount: 1000,
        merchant: "Amazon",
        categoryId: "cat_shopping",
        paymentMethod: "UPI",
        bankName: "HDFC",
        timestamp: new Date("2026-11-01T10:00:00.000Z"),
        source: "manual",
        transactionType: "DEBIT",
        type: "DEBIT",
        goalId: null,
        notes: null,
        confidence: 1,
        rawText: "",
        raw: "{}",
        isClubbed: false,
        clubbedSourceIds: "[]",
        clubbedSources: "[]",
        ...overrides,
    };
    state.transactions.push(tx);
    return tx;
}

describe("Goal Spending Consistency Across Transaction Flows", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.goals = [
            { id: "goal-1", title: "Laptop", spentAmount: 0 },
            { id: "goal-2", title: "Vacation", spentAmount: 0 },
        ];
        state.transactions = [];
        state.balance = 100000;
        state.nextTxSeq = 1;
    });

    it("never double-counts when clubbing goal-tagged transactions and separating them back", async () => {
        seedTx({ id: "tx-a", amount: 1000, goalId: "goal-1", merchant: "Flipkart" });
        seedTx({ id: "tx-b", amount: 500, goalId: null, merchant: "Mouse" });
        state.goals[0].spentAmount = 1000;

        // 1. Club tx-a (goal-1) and tx-b (untagged) into a club WITHOUT passing goalId (or explicit goal-1)
        const clubRes = await CLUB(
            new Request("http://localhost/api/transactions/club", {
                method: "POST",
                body: JSON.stringify({
                    transactionIds: ["tx-a", "tx-b"],
                    merchant: "Laptop Bundle",
                    category: "Shopping",
                    paymentMethod: "UPI",
                    transactionType: "DEBIT",
                    goalId: "goal-1",
                }),
            }),
        );
        expect(clubRes.status).toBe(200);
        // Should be 1500 (NOT 1000 + 1500 = 2500!)
        expect(state.goals[0].spentAmount).toBe(1500);

        const clubbedTx = state.transactions.find((t) => t.isClubbed)!;
        expect(clubbedTx.goalId).toBe("goal-1");

        // 2. Separate tx-b back out: tx-a (goal-1: 1000) and tx-b (null: 500) are restored
        const sepRes = await SEPARATE(
            new Request(`http://localhost/api/transactions/club/${clubbedTx.id}/separate`, {
                method: "POST",
                body: JSON.stringify({ sourceId: "tx-b" }),
            }),
            { params: Promise.resolve({ id: clubbedTx.id }) },
        );
        expect(sepRes.status).toBe(200);
        // Should revert back to 1000 (matching tx-a only, NOT 1500!)
        expect(state.goals[0].spentAmount).toBe(1000);
        expect(state.transactions).toHaveLength(2);
    });

    it("reverts goal spentAmount when clubbing goal-tagged tx into an untagged club", async () => {
        seedTx({ id: "tx-a", amount: 1200, goalId: "goal-1" });
        seedTx({ id: "tx-b", amount: 800, goalId: null });
        state.goals[0].spentAmount = 1200;

        const clubRes = await CLUB(
            new Request("http://localhost/api/transactions/club", {
                method: "POST",
                body: JSON.stringify({
                    transactionIds: ["tx-a", "tx-b"],
                    merchant: "Combined",
                    category: "Shopping",
                    paymentMethod: "Card",
                    transactionType: "DEBIT",
                    goalId: null,
                }),
            }),
        );
        expect(clubRes.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(0);
    });

    it("adjusts goal spentAmount during partial separation and clears goalId if remaining flips to credit", async () => {
        seedTx({ id: "tx-1", amount: 1000, type: "DEBIT", transactionType: "DEBIT", goalId: null });
        seedTx({ id: "tx-2", amount: 400, type: "DEBIT", transactionType: "DEBIT", goalId: null });
        seedTx({ id: "tx-3", amount: 900, type: "CREDIT", transactionType: "CREDIT", goalId: null });

        // Net = -1000 - 400 + 900 = -500 (DEBIT 500), tagged to goal-1
        const clubRes = await CLUB(
            new Request("http://localhost/api/transactions/club", {
                method: "POST",
                body: JSON.stringify({
                    transactionIds: ["tx-1", "tx-2", "tx-3"],
                    merchant: "Net Purchase",
                    category: "Shopping",
                    paymentMethod: "UPI",
                    transactionType: "DEBIT",
                    goalId: "goal-1",
                }),
            }),
        );
        expect(clubRes.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(500);

        const club = state.transactions[0];
        // Separate tx-1 (DEBIT 1000) -> remaining is tx-2 (-400) + tx-3 (+900) = +500 CREDIT!
        const sepRes = await SEPARATE(
            new Request(`http://localhost/api/transactions/club/${club.id}/separate`, {
                method: "POST",
                body: JSON.stringify({ sourceId: "tx-1", transactionType: "CREDIT" }),
            }),
            { params: Promise.resolve({ id: club.id }) },
        );
        expect(sepRes.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(0);
        const updatedClub = state.transactions.find((t) => t.id === club.id)!;
        expect(updatedClub.goalId).toBeNull();
    });

    it("accurately updates spentAmount on PATCH amount/goal/type edits and heals pre-existing drift", async () => {
        seedTx({ id: "tx-1", amount: 1000, goalId: "goal-1" });
        // Simulate pre-existing drift (e.g. 2500 instead of 1000)
        state.goals[0].spentAmount = 2500;

        // 1. Edit amount 1000 -> 600
        const patchRes1 = await PATCH(
            new Request("http://localhost/api/transactions/tx-1", {
                method: "PATCH",
                body: JSON.stringify({ amount: 600 }),
            }),
            { params: Promise.resolve({ id: "tx-1" }) },
        );
        expect(patchRes1.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(600);
        // Partial PATCH must also preserve paymentMethod and transactionType
        expect(state.transactions[0].paymentMethod).toBe("UPI");
        expect(state.transactions[0].transactionType).toBe("DEBIT");

        // 2. Switch goal-1 -> goal-2
        const patchRes2 = await PATCH(
            new Request("http://localhost/api/transactions/tx-1", {
                method: "PATCH",
                body: JSON.stringify({ goalId: "goal-2" }),
            }),
            { params: Promise.resolve({ id: "tx-1" }) },
        );
        expect(patchRes2.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(0);
        expect(state.goals[1].spentAmount).toBe(600);

        // 3. Change type DEBIT -> CREDIT (detaches goal-2 and reverts spentAmount)
        const patchRes3 = await PATCH(
            new Request("http://localhost/api/transactions/tx-1", {
                method: "PATCH",
                body: JSON.stringify({ transactionType: "CREDIT" }),
            }),
            { params: Promise.resolve({ id: "tx-1" }) },
        );
        expect(patchRes3.status).toBe(200);
        expect(state.transactions[0].goalId).toBeNull();
        expect(state.goals[1].spentAmount).toBe(0);
    });

    it("reconciles spentAmount on single DELETE and bulk DELETE (including drifted values)", async () => {
        seedTx({ id: "tx-1", amount: 700, goalId: "goal-1" });
        seedTx({ id: "tx-2", amount: 300, goalId: "goal-1" });
        state.goals[0].spentAmount = 5000; // Drifted high

        const delRes = await DELETE(
            new Request("http://localhost/api/transactions/tx-1", { method: "DELETE" }),
            { params: Promise.resolve({ id: "tx-1" }) },
        );
        expect(delRes.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(300);

        const bulkRes = await BULK_DELETE(
            new Request("http://localhost/api/transactions/bulk", {
                method: "DELETE",
                body: JSON.stringify({ all: true }),
            }),
        );
        expect(bulkRes.status).toBe(200);
        expect(state.goals[0].spentAmount).toBe(0);
    });
});

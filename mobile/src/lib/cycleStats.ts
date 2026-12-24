import { apiUrl } from "./apiBaseUrl";

type RawTx = {
  amount?: number | null;
  timestamp?: string | null;
  type?: string | null;
  transactionType?: string | null;
  merchant?: string | null;
  notes?: string | null;
};

const CREDIT_TYPES = new Set([
  "CREDIT",
  "CREDITED",
  "SALARY",
  "REFUND",
  "INCOME",
  "PPF WITHDRAWAL",
  "EPF WITHDRAWAL",
  "BROKER WITHDRAWAL",
]);

const INTERNAL_TRANSFER_TYPES = new Set([
  "SELF_TRANSFER",
  "CREDIT CARD DEPOSIT",
  "BROKER DEPOSIT",
  "BROKER WITHDRAWAL",
]);

const SELF_TRANSFER_TEXT_REGEX =
  /\b(?:self\s*transfer|own\s*account|transfer\s*to\s*self|credit\s*card\s*bill|cc\s*bill|cred\s*pay|card\s*payment)\b/i;

function isInternalTransfer(tx: RawTx): boolean {
  const norm = String(tx.transactionType || tx.type || "").trim().toUpperCase();
  if (INTERNAL_TRANSFER_TYPES.has(norm)) return true;
  if (norm === "TRANSFER") {
    if (String(tx.type || "").trim().toUpperCase() === "CREDIT") return true;
    const text = `${tx.merchant || ""} ${tx.notes || ""}`;
    return !text.trim() || SELF_TRANSFER_TEXT_REGEX.test(text);
  }
  return false;
}

function isCredit(tx: RawTx): boolean {
  const norm = String(tx.transactionType || tx.type || "").trim().toUpperCase();
  return CREDIT_TYPES.has(norm);
}

export type ClientLast90Stats = {
  lastCycle: { cycleDays: number; income: number; expenses: number; surplus: number };
  avg90Income: number;
  avg90Expenses: number;
};

// shortcut: client-side fallback when deployed backend omits `lastCycle` / `averagesLive`, remove once backend is redeployed.
export async function fetchClientLast90Stats(configuredCycleDays?: number | null): Promise<ClientLast90Stats> {
  const all: RawTx[] = [];
  const firstRes = await fetch(apiUrl("/api/transactions/list?dateRange=last90&page=1&pageSize=100"));
  if (firstRes.ok) {
    const firstJson = await firstRes.json();
    const firstRows = (firstJson?.transactions ?? firstJson?.data ?? []) as RawTx[];
    all.push(...firstRows);
    const totalPages = Math.min(10, Number(firstJson?.totalPages ?? 1));
    if (totalPages > 1) {
      const rest = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, i) =>
          fetch(apiUrl(`/api/transactions/list?dateRange=last90&page=${i + 2}&pageSize=100`))
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => ((j?.transactions ?? j?.data ?? []) as RawTx[]))
            .catch(() => [] as RawTx[]),
        ),
      );
      for (const rows of rest) all.push(...rows);
    }
  }

  const clampCycle = (d: number) => Math.max(30, Math.min(33, Math.round(d)));
  let cycleDays = clampCycle(configuredCycleDays ?? 33);
  const salaryDates = all
    .filter((t) => {
      const k = String(t.transactionType || "").trim().toUpperCase();
      return (k === "SALARY" || k === "CREDITED") && Math.abs(t.amount || 0) > 0 && t.timestamp;
    })
    .map((t) => new Date(t.timestamp as string).getTime())
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => b - a);
  if (salaryDates.length >= 2) {
    cycleDays = clampCycle(Math.abs(salaryDates[0] - salaryDates[1]) / (24 * 60 * 60 * 1000));
  }

  const nowMs = Date.now();
  const cycleStartMs = nowMs - cycleDays * 24 * 60 * 60 * 1000;
  let cycleInc = 0;
  let cycleExp = 0;
  let inc90 = 0;
  let exp90 = 0;

  for (const tx of all) {
    if (!tx.timestamp || isInternalTransfer(tx)) continue;
    const ms = new Date(tx.timestamp).getTime();
    if (!Number.isFinite(ms)) continue;
    const amt = Math.abs(Number(tx.amount || 0));
    const credit = isCredit(tx);
    if (credit) inc90 += amt;
    else exp90 += amt;
    if (ms >= cycleStartMs) {
      if (credit) cycleInc += amt;
      else cycleExp += amt;
    }
  }

  return {
    lastCycle: {
      cycleDays,
      income: Math.round(cycleInc),
      expenses: Math.round(cycleExp),
      surplus: Math.round(cycleInc - cycleExp),
    },
    avg90Income: Math.round(inc90 / 3),
    avg90Expenses: Math.round(exp90 / 3),
  };
}

"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import type { EmergencyFundData } from "@/src/types/goal";
import { formatCurrency } from "@/src/services/shared/formatting";

export function EmergencyFundWidget({ ef }: { ef?: EmergencyFundData }) {
    const [showBreakdown, setShowBreakdown] = useState(false);
    const [savingTxId, setSavingTxId] = useState<string | null>(null);
    const queryClient = useQueryClient();

    if (!ef) {
        return (
            <Card className="overflow-hidden border-orange-700/30 bg-gradient-to-br from-orange-950/30 to-amber-950/10 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 shadow-lg shadow-orange-900/10">
                <div className="flex items-center gap-3">
                    <span className="text-2xl">🛡️</span>
                    <div>
                        <div className="text-sm font-semibold text-orange-300">Emergency Fund</div>
                        <div className="text-xs text-slate-500">Loading...</div>
                    </div>
                </div>
            </Card>
        );
    }

    const progressClamped = Math.min(100, Math.max(0, ef.progressPct));
    const fmt = (n: number) => formatCurrency(n, "INR");

    const etaLabel = ef.estimatedCompletionDate
        ? new Date(ef.estimatedCompletionDate).toLocaleDateString("en-IN", { month: "short", year: "numeric" })
        : null;

    const breakdown = ef.efBreakdown;

    async function handleReviewAction(txId: string, classification: string) {
        setSavingTxId(txId);
        try {
            const res = await fetch("/api/emergency-fund/overrides", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ txId, classification }),
            });
            if (res.ok) {
                await Promise.all([
                    queryClient.invalidateQueries({ queryKey: ["emergencyFund"] }),
                    queryClient.invalidateQueries({ queryKey: ["goalOverview"] }),
                ]);
            }
        } finally {
            setSavingTxId(null);
        }
    }

    return (
        <Card className={`overflow-hidden border shadow-xl shadow-black/20 backdrop-blur ${
            ef.isComplete
                ? "border-emerald-700/40 bg-gradient-to-br from-emerald-950/30 to-teal-950/10"
                : "border-orange-700/40 bg-gradient-to-br from-orange-950/30 to-amber-950/10"
        }`}>
            <div className="px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
                {/* Header */}
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                    <div className="flex items-center gap-3">
                        <div className={`flex h-12 w-12 items-center justify-center rounded-2xl text-2xl shadow-inner ${
                            ef.isComplete ? "bg-emerald-500/20" : "bg-orange-500/20"
                        }`}>
                            {ef.isComplete ? "✅" : "🛡️"}
                        </div>
                        <div>
                            <div className={`text-xs font-semibold uppercase tracking-[0.3em] ${
                                ef.isComplete ? "text-emerald-400/80" : "text-orange-400/80"
                            }`}>First Priority</div>
                            <div className="mt-0.5 text-xl font-bold text-white">Emergency Fund</div>
                            <div className="text-xs text-slate-400">{ef.targetMonths} months of normalized lifestyle burn covered</div>
                        </div>
                    </div>

                    {/* Status badge */}
                    {ef.isComplete ? (
                        <div className="flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5">
                            <div className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                            <span className="text-xs font-medium text-emerald-300">Fully Funded — Goals Unlocked</span>
                        </div>
                    ) : (
                        <div className="flex items-center gap-2 rounded-full border border-orange-500/30 bg-orange-500/10 px-4 py-1.5">
                            <div className="h-2 w-2 rounded-full bg-orange-400 animate-pulse" />
                            <span className="text-xs font-medium text-orange-300">Building Reserve (Tier {ef.efRatio ? Math.round(ef.efRatio * 100) : 70}% EF)</span>
                        </div>
                    )}
                </div>

                {/* Progress bar */}
                <div className="mt-6">
                    <div className="mb-2 flex items-end justify-between">
                        <div>
                            <span className={`text-3xl font-bold ${
                                ef.isComplete ? "text-emerald-300" : "text-orange-300"
                            }`}>{progressClamped.toFixed(1)}%</span>
                            <span className="ml-2 text-sm text-slate-400">funded</span>
                        </div>
                        {!ef.isComplete && etaLabel && (
                            <div className="text-right">
                                <div className="text-xs text-slate-500 uppercase tracking-wide">Est. completion</div>
                                <div className="text-sm font-semibold text-orange-200">{etaLabel}</div>
                                {ef.monthsToComplete && (
                                    <div className="text-xs text-slate-500">{ef.monthsToComplete} month{ef.monthsToComplete === 1 ? "" : "s"} away</div>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="relative h-4 w-full overflow-hidden rounded-full bg-white/5">
                        <div
                            className={`h-4 rounded-full transition-all duration-700 ease-out ${
                                ef.isComplete
                                    ? "bg-gradient-to-r from-emerald-400 to-teal-400"
                                    : "bg-gradient-to-r from-orange-500 to-amber-400"
                            }`}
                            style={{ width: `${progressClamped}%` }}
                        />
                        {/* Shimmer effect */}
                        {!ef.isComplete && progressClamped > 5 && (
                            <div
                                className="absolute inset-y-0 left-0 w-full rounded-full"
                                style={{
                                    background: "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.15) 50%, transparent 100%)",
                                    width: `${progressClamped}%`,
                                    animation: "shimmer 2s infinite",
                                }}
                            />
                        )}
                    </div>
                </div>

                {/* Stat grid */}
                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                        <div className="text-xs uppercase tracking-[0.25em] text-slate-500">Needed</div>
                        <div className="mt-2 text-base font-semibold text-white">{fmt(ef.targetAmount)}</div>
                        <div className="mt-0.5 text-xs text-slate-500">{ef.targetMonths}M × norm. burn</div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                        <div className="text-xs uppercase tracking-[0.25em] text-slate-500">Saved</div>
                        <div className={`mt-2 text-base font-semibold ${
                            ef.savedAmount >= ef.targetAmount ? "text-emerald-300" : "text-white"
                        }`}>{fmt(ef.savedAmount)}</div>
                        <div className="mt-0.5 text-xs text-slate-500">in emergency fund</div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                        <div className="text-xs uppercase tracking-[0.25em] text-slate-500">Shortfall</div>
                        <div className={`mt-2 text-base font-semibold ${
                            ef.shortfall === 0 ? "text-emerald-300" : "text-rose-300"
                        }`}>{ef.shortfall === 0 ? "None" : fmt(ef.shortfall)}</div>
                        <div className="mt-0.5 text-xs text-slate-500">remaining to save</div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                        <div className="text-xs uppercase tracking-[0.25em] text-slate-500">Norm. Burn/M</div>
                        <div className="mt-2 text-base font-semibold text-white">{fmt(ef.avgMonthlyExpenses)}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                            {breakdown
                                ? `${fmt(breakdown.recurringMonthlyCommitments)} fixed + ${fmt(breakdown.normalizedVariableMonthlyExpenses)} var`
                                : "6M rolling normalized"}
                        </div>
                    </div>
                </div>

                {/* Expandable EF Target Breakdown */}
                {breakdown && (
                    <div className="mt-4">
                        <button
                            type="button"
                            onClick={() => setShowBreakdown((v) => !v)}
                            className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-black/25 px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-black/40 transition-colors"
                        >
                            <span className="flex items-center gap-2">
                                <span>Target Calculation Breakdown</span>
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-mono ${
                                    breakdown.confidence.level === "HIGH"
                                        ? "bg-emerald-500/20 text-emerald-300"
                                        : breakdown.confidence.level === "MEDIUM"
                                            ? "bg-amber-500/20 text-amber-300"
                                            : "bg-rose-500/20 text-rose-300"
                                }`}>
                                    {breakdown.confidence.level} ({breakdown.confidence.score}%)
                                </span>
                                {breakdown.reviewCandidates.length > 0 && (
                                    <span className="rounded-full bg-orange-500/20 px-2 py-0.5 text-[10px] font-semibold text-orange-300">
                                        {breakdown.reviewCandidates.length} to review
                                    </span>
                                )}
                            </span>
                            <span className="text-slate-400">{showBreakdown ? "Hide ▲" : "Show ▼"}</span>
                        </button>

                        {showBreakdown && (
                            <div className="mt-3 space-y-4 rounded-xl border border-white/10 bg-black/30 p-4 text-xs">
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <div className="space-y-2 rounded-lg border border-white/5 bg-black/20 p-3">
                                        <div className="flex items-center justify-between font-semibold text-slate-200">
                                            <span>Recurring Commitments</span>
                                            <span>{fmt(breakdown.recurringMonthlyCommitments)}/mo</span>
                                        </div>
                                        {breakdown.recurringItems.length === 0 ? (
                                            <div className="text-slate-500">No recurring commitments detected yet.</div>
                                        ) : (
                                            <ul className="space-y-1 text-slate-300">
                                                {breakdown.recurringItems.map((item) => (
                                                    <li key={item.id} className="flex items-center justify-between gap-2">
                                                        <span className="truncate">
                                                            {item.merchant}{" "}
                                                            <span className="text-[10px] text-slate-500">({item.interval})</span>
                                                        </span>
                                                        <span className="font-mono text-slate-200">{fmt(Math.round(item.monthlyEquivalent))}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>

                                    <div className="space-y-2 rounded-lg border border-white/5 bg-black/20 p-3">
                                        <div className="flex items-center justify-between font-semibold text-slate-200">
                                            <span>Normalized Variable Expenses</span>
                                            <span>{fmt(breakdown.normalizedVariableMonthlyExpenses)}/mo</span>
                                        </div>
                                        {breakdown.variableCategoryBreakdown.length === 0 ? (
                                            <div className="text-slate-500">Using profile/budget baseline.</div>
                                        ) : (
                                            <ul className="space-y-1 text-slate-300">
                                                {breakdown.variableCategoryBreakdown.slice(0, 6).map((cat) => (
                                                    <li key={cat.category} className="flex items-center justify-between gap-2">
                                                        <span>{cat.category}</span>
                                                        <span className="font-mono text-slate-200">{fmt(cat.monthlyAverage)}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                        <div className="border-t border-white/5 pt-2 flex items-center justify-between text-[11px] text-slate-400">
                                            <span>Essential-only burn (reference)</span>
                                            <span className="font-mono">{fmt(breakdown.essentialMonthlyBurnRate)}/mo</span>
                                        </div>
                                    </div>
                                </div>

                                {breakdown.excludedSummary.length > 0 && (
                                    <div className="rounded-lg border border-white/5 bg-black/20 p-3 space-y-1.5">
                                        <div className="flex items-center justify-between font-semibold text-slate-300">
                                            <span>Excluded from EF Calculation (6M window)</span>
                                            <span className="font-mono text-emerald-300">{fmt(breakdown.totalExcludedAmount)}</span>
                                        </div>
                                        <div className="grid gap-1 sm:grid-cols-2">
                                            {breakdown.excludedSummary.map((ex) => (
                                                <div key={ex.reason} className="flex items-center justify-between text-slate-400">
                                                    <span>{ex.label} ({ex.count})</span>
                                                    <span className="font-mono">{fmt(ex.totalAmount)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {breakdown.reviewCandidates.length > 0 && (
                                    <div className="rounded-lg border border-orange-500/20 bg-orange-950/20 p-3 space-y-2">
                                        <div className="font-semibold text-orange-300">Flagged Items for Optional Review</div>
                                        <div className="space-y-2">
                                            {breakdown.reviewCandidates.map((cand) => (
                                                <div key={cand.txId} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-white/5 pt-2 first:border-t-0 first:pt-0">
                                                    <div>
                                                        <div className="text-slate-200 font-medium">
                                                            {cand.merchant} — {fmt(cand.amount)}
                                                        </div>
                                                        <div className="text-[11px] text-slate-400">{cand.reasonLabel}</div>
                                                    </div>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        <button
                                                            type="button"
                                                            disabled={savingTxId === cand.txId}
                                                            onClick={() => void handleReviewAction(cand.txId, "EXCLUDE_ONE_TIME")}
                                                            className="rounded-md border border-orange-500/40 bg-orange-500/15 px-2 py-1 text-[11px] text-orange-200 hover:bg-orange-500/25 disabled:opacity-50"
                                                        >
                                                            Exclude One-Time
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={savingTxId === cand.txId}
                                                            onClick={() => void handleReviewAction(cand.txId, "EXCLUDE_DEPOSIT")}
                                                            className="rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-50"
                                                        >
                                                            Security Deposit
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={savingTxId === cand.txId}
                                                            onClick={() => void handleReviewAction(cand.txId, "INCLUDE_VARIABLE")}
                                                            className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                                                        >
                                                            Keep Normal
                                                        </button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {breakdown.confidence.reasons.length > 0 && (
                                    <div className="text-[11px] text-slate-400">
                                        {breakdown.confidence.reasons.join(" ")}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* Blocking banner */}
                {!ef.isComplete && (
                    <div className="mt-4 flex items-start gap-3 rounded-xl border border-orange-500/20 bg-orange-950/20 px-4 py-3">
                        <span className="mt-0.5 text-orange-400 text-base">⚠️</span>
                        <div className="text-xs text-orange-200/80 leading-relaxed">
                            <span className="font-semibold text-orange-300">Emergency Fund is incomplete.</span>{" "}
                            Target is based on your normalized monthly lifestyle burn ({fmt(ef.avgMonthlyExpenses)}/mo × {ef.targetMonths} months).
                        </div>
                    </div>
                )}
            </div>
        </Card>
    );
}

"use client";
import React, { useState, useRef, useEffect, useCallback, useSyncExternalStore } from "react";
import ReactMarkdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import ArtifactRenderer from "../components/advisor/ArtifactRenderer";
import type { AdvisorResponse } from "@/src/types/advisor";
import { History, Plus } from "lucide-react";
import ConversationSidebar from "./components/ConversationSidebar";
import NoriMascot from "../components/NoriMascot";
import {
    MASCOT_NAME,
    NORI_CELEBRATE_MS,
    NORI_IDLE_SLEEP_MS,
    getNoriMoodLabel,
    getNoriRouteQuips,
    getNoriStatusMood,
    pickNextQuip,
    resolveNoriChatMood,
} from "@/src/services/advisorMascot";
import { parseConversationTurns, type EnrichedConversation } from "@/src/services/aiConversation";

type ChatTurn = { question: string; response: AdvisorResponse | null };

type StatusPhase = "thinking" | "querying" | "processing" | "done";

type ToolCallState = { name: string; rowCount?: number; done: boolean };

type LiveStatus = {
    phase: StatusPhase;
    message: string;
    iteration: number;
    toolCalls: ToolCallState[];
} | null;

const POLL_INTERVAL_MS = 450;

function toolLabel(name: string): string {
    const map: Record<string, string> = {
        queryTransactions: "Transaction Records",
        aggregateTransactions: "Spending Aggregation",
        queryGoals: "Financial Goals",
        querySubscriptions: "Subscriptions",
        queryCategories: "Categories",
        getFinancialProfile: "Financial Profile",
        queryMemories: "AI Memory",
        queryInsights: "Financial Insights",
        queryBudgets: "Category Budgets",
        addBudget: "Create Budget",
        updateBudget: "Update Budget",
        deleteBudget: "Delete Budget",
        addTransaction: "Add Transaction",
        updateTransaction: "Update Transaction",
        deleteTransaction: "Delete Transaction",
        addGoal: "Add Goal",
        updateGoal: "Update Goal",
        deleteGoal: "Delete Goal",
        updateFinancialProfile: "Update Profile",
        addSubscription: "Add Subscription",
        updateSubscription: "Update Subscription",
        deleteSubscription: "Delete Subscription",
        addCategorizationRule: "Add Rule",
        deleteCategorizationRule: "Delete Rule",
        getDatabaseSchema: "Database Schema",
        writeDatabaseRecord: "Database Record",
    };
    return map[name] ?? name;
}

// ── Orbiting Loader (CSS keyframes, no extra deps) ────────────────────────────
const ORBIT_STYLE = `
@keyframes adv-orbit1 { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes adv-orbit2 { from { transform: rotate(120deg); } to { transform: rotate(480deg); } }
@keyframes adv-orbit3 { from { transform: rotate(240deg); } to { transform: rotate(600deg); } }
`;

function OrbitingLoader({ color }: { color: string }) {
    return (
        <div style={{ position: "relative", width: 14, height: 14, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <style>{ORBIT_STYLE}</style>
            <div style={{ position: "absolute", width: "100%", height: "100%", animation: "adv-orbit1 1.5s linear infinite" }}>
                <div style={{ width: 3.5, height: 3.5, borderRadius: "50%", backgroundColor: color, position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", boxShadow: `0 0 3px ${color}` }} />
            </div>
            <div style={{ position: "absolute", width: "100%", height: "100%", animation: "adv-orbit2 2s linear infinite" }}>
                <div style={{ width: 2.5, height: 2.5, borderRadius: "50%", backgroundColor: color, opacity: 0.7, position: "absolute", top: 2, left: "50%", transform: "translateX(-50%)" }} />
            </div>
            <div style={{ position: "absolute", width: "100%", height: "100%", animation: "adv-orbit3 2.5s linear infinite" }}>
                <div style={{ width: 1.5, height: 1.5, borderRadius: "50%", backgroundColor: color, opacity: 0.5, position: "absolute", top: 4, left: "50%", transform: "translateX(-50%)" }} />
            </div>
        </div>
    );
}

// ── LiveStatusPanel — mirrors the mobile LiveStatusPanel ─────────────────────
function LiveStatusPanel({ status }: { status: NonNullable<LiveStatus> }) {
    const isDone = status.phase === "done";

    return (
        <div
            className={`flex flex-col gap-2.5 rounded-2xl border px-4 py-3 text-[13px] transition-all ${
                isDone
                    ? "border-emerald-800/30 bg-emerald-950/20"
                    : "border-zinc-700/40 bg-zinc-900/50"
            }`}
        >
            {/* Header row */}
            <div className="flex items-center gap-2.5">
                <NoriMascot
                    size={54}
                    mood={getNoriStatusMood(status.phase)}
                    showShadow={false}
                />

                <span className={`flex-1 font-medium leading-snug ${isDone ? "text-emerald-400" : "text-zinc-200"}`}>
                    {status.message}
                </span>

                {status.iteration > 0 && !isDone && (
                    <span className="shrink-0 rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-[10px] tracking-wide text-zinc-500">
                        step {status.iteration}
                    </span>
                )}
            </div>

            {/* Tool call rows */}
            {status.toolCalls.length > 0 && (
                <div className="ml-1 flex flex-col gap-1.5 border-l border-zinc-700/50 pl-4">
                    {status.toolCalls.map((tc, i) => (
                        <div key={`${tc.name}-${i}`} className="flex items-center gap-2">
                            {tc.done ? (
                                <svg width="11" height="11" viewBox="0 0 11 11" fill="none" className="shrink-0">
                                    <path d="M2 5.5l2.5 2.5 4.5-4.5" stroke="#34d399" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                            ) : (
                                <OrbitingLoader color="#a78bfa" />
                            )}

                            {/* DB icon */}
                            <svg width="11" height="11" viewBox="0 0 11 11" fill="none" className="shrink-0 opacity-40">
                                <rect x="1" y="1" width="9" height="9" rx="1.5" stroke={tc.done ? "#34d399" : "#a78bfa"} strokeWidth="1.2" />
                                <line x1="3" y1="4" x2="8" y2="4" stroke={tc.done ? "#34d399" : "#a78bfa"} strokeWidth="1" strokeLinecap="round" />
                                <line x1="3" y1="6.5" x2="6" y2="6.5" stroke={tc.done ? "#34d399" : "#a78bfa"} strokeWidth="1" strokeLinecap="round" />
                            </svg>

                            <span className="flex-1 font-mono text-[11px] text-zinc-400">
                                {toolLabel(tc.name)}
                            </span>

                            {tc.done && tc.rowCount !== undefined ? (
                                <span className="shrink-0 font-mono text-[10px] text-emerald-500">
                                    {tc.rowCount} {tc.rowCount === 1 ? "row" : "rows"}
                                </span>
                            ) : !tc.done ? (
                                <span className="shrink-0 font-mono text-[10px] text-zinc-600">
                                    querying…
                                </span>
                            ) : null}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function useStatusPoller(requestId: string | null, active: boolean): LiveStatus {
    const [status, setStatus] = useState<LiveStatus>(null);
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const serverStatusReceivedRef = useRef(false);

    useEffect(() => {
        if (!active || !requestId) {
            const timeout = setTimeout(() => {
                setStatus(null);
            }, 300);
            if (timerRef.current) clearInterval(timerRef.current);
            if (progressTimerRef.current) clearInterval(progressTimerRef.current);
            serverStatusReceivedRef.current = false;
            return () => clearTimeout(timeout);
        }

        let cancelled = false;

        // Instant optimistic status for 0ms visual feedback
        const initialStatus: NonNullable<LiveStatus> = {
            phase: "thinking",
            message: "Connecting & loading financial profile…",
            iteration: 0,
            toolCalls: [],
        };
        queueMicrotask(() => {
            if (!cancelled) {
                setStatus(initialStatus);
            }
        });
        let progressStep = 0;
        const progressSteps = [
            "Connecting & loading financial profile…",
            "Analyzing recent transactions & categories…",
            "Checking budget limits & active goals…",
            "Evaluating cashflow & financial profile…",
            "Synthesizing personalized advice…",
        ];

        progressTimerRef.current = setInterval(() => {
            if (cancelled || serverStatusReceivedRef.current) return;
            progressStep = Math.min(progressStep + 1, progressSteps.length - 1);
            setStatus((prev) => {
                if (serverStatusReceivedRef.current && prev) return prev;
                return {
                    phase: progressStep >= 4 ? "processing" : "thinking",
                    message: progressSteps[progressStep],
                    iteration: 0,
                    toolCalls: [],
                };
            });
        }, 1600);

        async function poll() {
            if (cancelled) return;
            try {
                const res = await fetch(
                    `/api/ai/advisor/status?requestId=${encodeURIComponent(requestId!)}`,
                    {
                        headers: {
                            "Cache-Control": "no-cache",
                            "Pragma": "no-cache",
                        },
                    }
                );
                if (!res.ok || cancelled) return;
                const data = await res.json();
                if (data?.type === "status") {
                    serverStatusReceivedRef.current = true;
                    setStatus(data as LiveStatus);
                }
            } catch { }
        }

        void poll();
        timerRef.current = setInterval(() => void poll(), POLL_INTERVAL_MS);

        return () => {
            cancelled = true;
            if (timerRef.current) clearInterval(timerRef.current);
            if (progressTimerRef.current) clearInterval(progressTimerRef.current);
        };
    }, [requestId, active]);

    return status;
}

const emptySubscribe = () => () => {};

export default function ChatClient() {
    const [conversationId, setConversationId] = useState<string>(() => `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [q, setQ] = useState("");
    const [threads, setThreads] = useState<ChatTurn[]>([]);
    const [loading, setLoading] = useState(false);
    const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
    const [noriQuipIndex, setNoriQuipIndex] = useState(0);
    const [noriPoked, setNoriPoked] = useState(false);
    const [celebrating, setCelebrating] = useState(false);
    const [isSleepy, setIsSleepy] = useState(false);
    const liveRef = useRef<HTMLDivElement | null>(null);
    const inFlightRef = useRef(false);
    const celebrateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const idleSleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const hour = useSyncExternalStore(
        emptySubscribe,
        () => new Date().getHours(),
        () => 14,
    );

    const liveStatus = useStatusPoller(activeRequestId, loading);
    const chatQuips = getNoriRouteQuips("/advisor");
    const activeQuip = pickNextQuip(chatQuips, noriQuipIndex).quip;
    const latestTurnFailed = Boolean(threads.length && threads[threads.length - 1]?.response?.narrative?.startsWith("Error:"));
    const isTyping = q.trim().length > 0;
    const headerMood = resolveNoriChatMood({
        loading,
        phase: liveStatus?.phase ?? "thinking",
        celebrating,
        hasError: latestTurnFailed,
        isTyping,
        isSleepy,
        hasThreads: threads.length > 0,
        pokedMood: noriPoked ? activeQuip.mood : null,
        hour,
    });

    const resetIdleSleep = useCallback(() => {
        setIsSleepy(false);
        if (idleSleepTimerRef.current) clearTimeout(idleSleepTimerRef.current);
        idleSleepTimerRef.current = setTimeout(() => {
            setIsSleepy(true);
            setNoriPoked(false);
        }, NORI_IDLE_SLEEP_MS);
    }, []);

    useEffect(() => {
        idleSleepTimerRef.current = setTimeout(() => {
            setIsSleepy(true);
            setNoriPoked(false);
        }, NORI_IDLE_SLEEP_MS);
        return () => {
            if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
            if (idleSleepTimerRef.current) clearTimeout(idleSleepTimerRef.current);
        };
    }, []);

    const cycleNoriMood = useCallback(() => {
        resetIdleSleep();
        if (noriPoked) {
            setNoriQuipIndex((i) => i + 1);
        } else {
            setNoriPoked(true);
        }
    }, [noriPoked, resetIdleSleep]);

    const handleSelectConversation = useCallback((conv: EnrichedConversation) => {
        const turns = parseConversationTurns(conv.value);
        setThreads(turns);
        setConversationId(conv.key.replace(/^chat:/, ""));
        setQ("");
    }, []);

    useEffect(() => {
        if (liveRef.current) liveRef.current.scrollTop = liveRef.current.scrollHeight;
    }, [threads, liveStatus]);

    const send = useCallback(async (text?: string) => {
        const messageText = typeof text === "string" ? text : q;
        if (!messageText.trim() || inFlightRef.current) return;
        inFlightRef.current = true;

        const user = messageText.trim();
        const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        setActiveRequestId(requestId);
        setCelebrating(false);
        setNoriPoked(false);
        resetIdleSleep();
        setThreads((prev) => [...prev, { question: user, response: null }]);
        if (typeof text !== "string") {
            setQ("");
        }
        setLoading(true);

        try {
            const history = threads.slice(-8).map((turn) => ({
                question: turn.question,
                response: turn.response?.narrative || "",
            }));

            const res = await fetch("/api/ai/advisor", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ question: user, history, requestId }),
            });

            const contentType = res.headers.get("content-type") || "";
            let reply: AdvisorResponse;

            if (contentType.includes("application/json")) {
                const data = await res.json();
                reply = {
                    narrative:
                        typeof data?.narrative === "string" ? data.narrative
                            : typeof data?.text === "string" ? data.text
                                : typeof data?.error === "string" ? data.error
                                    : JSON.stringify(data),
                    artifacts: Array.isArray(data?.artifacts) ? data.artifacts : [],
                };
            } else {
                const raw = await res.text();
                reply = { narrative: raw.trim() || "No response", artifacts: [] };
            }

            setThreads((prev) => {
                if (!prev.length) return prev;
                const next = [...prev];
                next[next.length - 1] = { ...next[next.length - 1], response: reply };
                return next;
            });

            if (reply.narrative.trim() && !reply.narrative.startsWith("Error:")) {
                setCelebrating(true);
                if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
                celebrateTimerRef.current = setTimeout(() => setCelebrating(false), NORI_CELEBRATE_MS);
            }

            if (reply.narrative.trim()) {
                const nextThreads = [
                    ...threads,
                    { question: user, response: reply },
                ];
                fetch("/api/ai/memory", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        conversationId,
                        question: user,
                        response: reply,
                        value: JSON.stringify(nextThreads),
                        tags: ["chat"],
                    }),
                }).catch(() => { });
            }
        } catch (error) {
            setThreads((prev) => {
                if (!prev.length) return prev;
                const next = [...prev];
                next[next.length - 1] = {
                    ...next[next.length - 1],
                    response: { narrative: "Error: " + String(error), artifacts: [] },
                };
                return next;
            });
        } finally {
            setLoading(false);
            setActiveRequestId(null);
            inFlightRef.current = false;
            resetIdleSleep();
        }
    }, [q, threads, conversationId, resetIdleSleep]);

    // ── Dynamic AI suggestions (cached for 12 h) ──────────────────────────────
    const SUGGESTIONS_CACHE_KEY = "web_advisor_suggestions_v1";
    const SUGGESTIONS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
    const [suggestions, setSuggestions] = useState<string[]>([]);
    const [suggestionsLoading, setSuggestionsLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;

        async function loadSuggestions() {
            try {
                const cached = typeof window !== "undefined" ? localStorage.getItem(SUGGESTIONS_CACHE_KEY) : null;
                if (cached) {
                    const parsed = JSON.parse(cached) as { ts: number; suggestions: string[] };
                    const ageMs = Date.now() - parsed.ts;
                    if (ageMs < SUGGESTIONS_TTL_MS && Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0) {
                        if (!cancelled) {
                            setSuggestions(parsed.suggestions);
                            setSuggestionsLoading(false);
                        }
                        return;
                    }
                }
            } catch {
                // Ignore cache parse errors
            }

            try {
                const res = await fetch("/api/ai/advisor/suggestions");
                const data = await res.json();
                if (!cancelled && Array.isArray(data?.suggestions) && data.suggestions.length > 0) {
                    setSuggestions(data.suggestions);
                    if (typeof window !== "undefined") {
                        try {
                            localStorage.setItem(
                                SUGGESTIONS_CACHE_KEY,
                                JSON.stringify({ ts: Date.now(), suggestions: data.suggestions })
                            );
                        } catch { /* non-fatal */ }
                    }
                }
            } catch {
                // Fetch failed — fallback will remain or empty
            } finally {
                if (!cancelled) setSuggestionsLoading(false);
            }
        }

        void loadSuggestions();
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <>
            <Card aria-label="AI financial chat" className="flex h-[70vh] flex-col px-6 sm:px-10">
                {/* Top toolbar */}
                <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3 pt-2 mb-2">
                    <div className="flex items-center gap-2.5">
                        <NoriMascot
                            size={42}
                            mood={headerMood}
                            showShadow={false}
                            label={`Tap ${MASCOT_NAME} to cycle moods`}
                            onClick={cycleNoriMood}
                        />
                        <div className="flex items-center gap-2">
                            <span className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                                {getNoriMoodLabel(headerMood)}
                            </span>
                            <span className="text-xs font-medium text-zinc-400">
                                {loading
                                    ? `${MASCOT_NAME} is checking…`
                                    : celebrating
                                      ? "Done! Here you go!"
                                      : isTyping
                                        ? "Ooh, listening…"
                                        : threads.length
                                          ? `${threads.length} turn${threads.length > 1 ? "s" : ""}`
                                          : `${MASCOT_NAME} is ready`}
                            </span>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSidebarOpen(true)}
                            className="h-8 gap-1.5 rounded-lg border-zinc-800 bg-zinc-900/60 text-xs text-zinc-300 hover:border-purple-500/50 hover:bg-purple-950/20 hover:text-purple-200"
                            type="button"
                        >
                            <History className="h-3.5 w-3.5 text-purple-400" />
                            Past Conversations
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                setThreads([]);
                                setQ("");
                                setConversationId(`chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
                            }}
                            disabled={loading}
                            className="h-8 gap-1.5 rounded-lg border-zinc-800 bg-zinc-900/60 text-xs text-zinc-300 hover:text-zinc-100"
                            type="button"
                        >
                            <Plus className="h-3.5 w-3.5" />
                            New Chat
                        </Button>
                    </div>
                </div>

                <div ref={liveRef} className="flex-1 overflow-auto" aria-live="polite">
                <div className="prose prose-invert max-w-none text-sm">
                    {!threads.length && (
                        <div className="my-6 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5 shadow-inner">
                            <div className="mb-4 flex flex-col items-center text-center sm:flex-row sm:items-center sm:gap-4 sm:text-left">
                                <NoriMascot
                                    size={124}
                                    mood={headerMood}
                                    label={`Poke ${MASCOT_NAME} to see moods and tips`}
                                    onClick={cycleNoriMood}
                                />
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                                        <span className="text-base font-semibold text-zinc-100">Hi! I&apos;m {MASCOT_NAME}</span>
                                        <span className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                                            {getNoriMoodLabel(headerMood)}
                                        </span>
                                        {suggestionsLoading && (
                                            <span className="flex items-center gap-1.5 rounded-full bg-purple-500/10 px-2 py-0.5 text-[11px] font-medium text-purple-400">
                                                <OrbitingLoader color="#a78bfa" /> syncing
                                            </span>
                                        )}
                                    </div>
                                    <p className="mt-1 text-xs text-zinc-300">
                                        {isTyping
                                            ? "Ooh, looks like a great question — hit send when ready!"
                                            : noriPoked
                                              ? activeQuip.text
                                              : isSleepy
                                                ? "Zzz… just resting my eyes! Start typing or tap me to wake me up."
                                                : suggestionsLoading
                                                  ? "Personalizing ideas based on your latest financial snapshot…"
                                                  : suggestions.length > 0
                                                    ? "Tap me to cycle through all my moods & tips, or pick a question below:"
                                                    : "Ask about a purchase, a goal deadline, cash runway, or what should move first."}
                                    </p>
                                </div>
                            </div>

                            <div className="flex flex-col gap-2">
                                {suggestionsLoading
                                    ? [0, 1, 2].map((i) => (
                                        <div
                                            key={i}
                                            className="h-10 animate-pulse rounded-xl border border-zinc-800/40 bg-zinc-850/40"
                                        />
                                    ))
                                    : suggestions.map((prompt) => (
                                        <button
                                            key={prompt}
                                            type="button"
                                            onClick={() => void send(prompt)}
                                            className="group flex items-center gap-2.5 rounded-xl border border-zinc-800/90 bg-zinc-900/70 px-3.5 py-2.5 text-left text-xs sm:text-sm text-zinc-300 transition-all hover:border-purple-500/50 hover:bg-purple-950/20 hover:text-purple-200"
                                        >
                                            <span className="text-purple-400 text-xs transition-transform group-hover:scale-110">
                                                ✦
                                            </span>
                                            <span className="flex-1">{prompt}</span>
                                        </button>
                                    ))}
                            </div>
                        </div>
                    )}
                    {threads.map((entry, index) => (
                        <div key={`${entry.question}-${index}`} className="mb-6">
                            <Card size="sm" className="bg-muted/40">
                                <CardContent className="px-4 py-3">
                                    <div className="prose prose-invert max-w-none text-sm text-foreground">
                                        <ReactMarkdown>{entry.question}</ReactMarkdown>
                                    </div>
                                </CardContent>
                            </Card>
                            {entry.response && (
                                <div className="mt-3 space-y-3">
                                    <div className="not-prose flex items-center gap-2 text-xs font-semibold text-indigo-300">
                                        <NoriMascot
                                            size={34}
                                            mood={
                                                entry.response.narrative.startsWith("Error:")
                                                    ? "alert"
                                                    : celebrating && index === threads.length - 1
                                                      ? "celebrating"
                                                      : "happy"
                                            }
                                            animate={celebrating && index === threads.length - 1}
                                            showShadow={false}
                                        />
                                        <span>{MASCOT_NAME}</span>
                                    </div>
                                    {!!entry.response.narrative && (
                                        <div className="prose prose-invert max-w-none text-sm">
                                            <ReactMarkdown>{entry.response.narrative}</ReactMarkdown>
                                        </div>
                                    )}
                                    {entry.response.artifacts.length > 0 && (
                                        <ArtifactRenderer artifacts={entry.response.artifacts} onAction={send} />
                                    )}
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                {loading && (
                    <div className="mb-4 mt-2">
                        <LiveStatusPanel
                            status={
                                liveStatus ?? {
                                    phase: "thinking",
                                    message: "Connecting & loading financial profile…",
                                    iteration: 0,
                                    toolCalls: [],
                                }
                            }
                        />
                    </div>
                )}
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:gap-5" role="form" aria-label="Send message">
                <div className="flex-1">
                    <Input
                        className="w-full"
                        value={q}
                        onChange={(e) => {
                            setQ(e.target.value);
                            setNoriPoked(false);
                            resetIdleSleep();
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                void send();
                            }
                        }}
                        aria-label={`Ask ${MASCOT_NAME}`}
                        placeholder={`Ask ${MASCOT_NAME} anything about your money…`}
                    />
                </div>
                <div className="flex gap-2 sm:gap-5">
                    <Button
                        variant="outline"
                        onClick={() => {
                            setThreads([]);
                            setQ("");
                            setConversationId(`chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
                        }}
                        disabled={loading}
                        className="flex-none rounded-lg"
                        aria-label="New chat"
                        type="button"
                    >
                        New Chat
                    </Button>
                    <Button
                        onClick={() => void send()}
                        disabled={loading}
                        className="flex-1 sm:flex-none sm:w-28 rounded-lg"
                        aria-label="Send message"
                    >
                        {loading ? "Thinking…" : "Send"}
                    </Button>
                </div>
            </div>
        </Card>

            <ConversationSidebar
                isOpen={sidebarOpen}
                onClose={() => setSidebarOpen(false)}
                onSelectConversation={handleSelectConversation}
                activeConversationId={conversationId}
                onNewChat={() => {
                    setThreads([]);
                    setQ("");
                    setConversationId(`chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
                }}
            />
        </>
    );
}

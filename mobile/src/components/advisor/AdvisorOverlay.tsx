import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import Markdown from "react-native-markdown-display";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAdvisorContext } from "../../providers/AdvisorProvider";
import { useTheme } from "../../providers/ThemeProvider";
import ArtifactRenderer from "./ArtifactRenderer";
import { ConfirmModal } from "../ConfirmModal";
import { GeminiAmbientGlow, GeminiBorderRing, MotionReveal, useAndroidKeyboardInset, useToast } from "../ui/NorthPrimitives";
import { NoriMascot } from "../NoriMascot";
import {
  MASCOT_NAME,
  NORI_CELEBRATE_MS,
  NORI_CHAT_QUIPS,
  NORI_IDLE_SLEEP_MS,
  getNoriGreeting,
  getNoriMoodLabel,
  getNoriStatusMood,
  pickNextQuip,
  resolveNoriChatMood,
} from "../../lib/noriMascot";
import { AdvisorHistorySkeleton, AdvisorSuggestionsSkeleton } from "../ui/NorthSkeletons";
import { apiUrl } from "../../lib/apiBaseUrl";
import type { AdvisorResponse } from "../../types/advisor";

const SUGGESTIONS_CACHE_KEY = "advisor_suggestions_v1";
const SUGGESTIONS_TTL_MS = 12 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 450;

type ChatTurn = { question: string; response: AdvisorResponse | null; runAt?: string };
type ToolCallState = { name: string; rowCount?: number; done: boolean };
type LiveStatus = {
  phase: "thinking" | "querying" | "processing" | "done";
  message: string;
  iteration: number;
  toolCalls: ToolCallState[];
} | null;

type SavedConversation = {
  id: string;
  key: string;
  name?: string | null;
  value: string;
  updatedAt?: string;
  expiresAt?: string | null;
  expiryLabel?: string;
};

function toolLabel(name: string): string {
  const map: Record<string, string> = {
    queryTransactions: "Transactions",
    aggregateTransactions: "Spending Aggregation",
    queryGoals: "Financial Goals",
    querySubscriptions: "Subscriptions",
    queryCategories: "Categories",
    getFinancialProfile: "Financial Profile",
    queryMemories: "AI Memory",
    queryInsights: "Insights",
    queryBudgets: "Budgets",
    getInvestmentSuggestion: "Investment Cycle",
    getInvestmentHistory: "Cycle History",
    addTransaction: "Add Transaction",
    updateTransaction: "Update Transaction",
    deleteTransaction: "Delete Transaction",
    addGoal: "Add Goal",
    updateGoal: "Update Goal",
    deleteGoal: "Delete Goal",
    addBudget: "Add Budget",
    updateBudget: "Update Budget",
    deleteBudget: "Delete Budget",
    addSubscription: "Add Subscription",
    updateSubscription: "Update Subscription",
    deleteSubscription: "Delete Subscription",
    updateFinancialProfile: "Update Profile",
    updateInvestmentAllocations: "Update Cycle Split",
    markInvestmentCompleted: "Complete Cycle",
  };
  return map[name] ?? name;
}

function normalizeResponse(raw: unknown): AdvisorResponse | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        return {
          narrative: typeof obj.narrative === "string" ? obj.narrative : "",
          artifacts: Array.isArray(obj.artifacts) ? obj.artifacts : [],
        };
      }
    } catch {
      return { narrative: raw, artifacts: [] };
    }
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    return {
      narrative: typeof obj.narrative === "string" ? obj.narrative : "",
      artifacts: Array.isArray(obj.artifacts) ? obj.artifacts : [],
    };
  }
  return null;
}

function parseTurns(raw: string): ChatTurn[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((t) => t && typeof t.question === "string")
        .map((t) => ({
          question: t.question,
          response: normalizeResponse(t.response),
          runAt: typeof t.runAt === "string" ? t.runAt : undefined,
        }));
    }
  } catch {
    // ignore invalid JSON
  }
  return [];
}

function useStatusPoller(requestId: string | null, active: boolean): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>(null);

  useEffect(() => {
    if (!active || !requestId) {
      const clearTimer = setTimeout(() => setStatus(null), 0);
      return () => clearTimeout(clearTimer);
    }

    let cancelled = false;
    const initTimer = setTimeout(() => {
      if (!cancelled) {
        setStatus({
          phase: "thinking",
          message: "Loading live financial context…",
          iteration: 0,
          toolCalls: [],
        });
      }
    }, 0);

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(
          apiUrl(`/api/ai/advisor/status?requestId=${encodeURIComponent(requestId)}`),
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (data?.type === "status") {
          setStatus(data as LiveStatus);
        }
      } catch {
        // ignore transient polling failure
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      clearInterval(timer);
    };
  }, [requestId, active]);

  return status;
}

export default function AdvisorOverlay() {
  const { isAdvisorOpen, closeAdvisor } = useAdvisorContext();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const androidKbHeight = useAndroidKeyboardInset(isAdvisorOpen);
  const { showToast } = useToast();

  const [tab, setTab] = useState<"chat" | "history">("chat");
  const [conversationId, setConversationId] = useState(() => `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const [threads, setThreads] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(true);
  const [noriQuipIndex, setNoriQuipIndex] = useState(0);
  const [noriPoked, setNoriPoked] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [isSleepy, setIsSleepy] = useState(false);

  // History state
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [history, setHistory] = useState<SavedConversation[]>([]);
  const [histPage, setHistPage] = useState(1);
  const [histHasMore, setHistHasMore] = useState(false);
  const [histTotal, setHistTotal] = useState(0);
  const [histLoading, setHistLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SavedConversation | null>(null);

  const inFlightRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const celebrateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleSleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveStatus = useStatusPoller(activeRequestId, loading);

  const resetIdleSleep = useCallback(() => {
    setIsSleepy(false);
    if (idleSleepTimerRef.current) clearTimeout(idleSleepTimerRef.current);
    idleSleepTimerRef.current = setTimeout(() => {
      setIsSleepy(true);
      setNoriPoked(false);
    }, NORI_IDLE_SLEEP_MS);
  }, []);

  useEffect(() => {
    if (!isAdvisorOpen) return;
    idleSleepTimerRef.current = setTimeout(() => {
      setIsSleepy(true);
      setNoriPoked(false);
    }, NORI_IDLE_SLEEP_MS);
    return () => {
      if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
      if (idleSleepTimerRef.current) clearTimeout(idleSleepTimerRef.current);
    };
  }, [isAdvisorOpen]);

  const cycleNoriMood = useCallback(() => {
    resetIdleSleep();
    if (noriPoked) {
      setNoriQuipIndex((i) => i + 1);
    } else {
      setNoriPoked(true);
    }
  }, [noriPoked, resetIdleSleep]);

  // Handle Android back button
  useEffect(() => {
    if (!isAdvisorOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeAdvisor();
      return true;
    });
    return () => sub.remove();
  }, [isAdvisorOpen, closeAdvisor]);

  // Load cached/live suggestions
  useEffect(() => {
    if (!isAdvisorOpen) return;
    let mounted = true;
    (async () => {
      try {
        const cached = await AsyncStorage.getItem(SUGGESTIONS_CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as { ts: number; items: string[] };
          if (Date.now() - parsed.ts < SUGGESTIONS_TTL_MS && Array.isArray(parsed.items) && parsed.items.length > 0) {
            if (mounted) {
              setSuggestions(parsed.items);
              setSuggestionsLoading(false);
            }
            return;
          }
        }
        const res = await fetch(apiUrl("/api/ai/advisor/suggestions"));
        if (!res.ok) return;
        const json = await res.json();
        const list = Array.isArray(json?.suggestions) ? json.suggestions : [];
        if (list.length > 0 && mounted) {
          setSuggestions(list);
          AsyncStorage.setItem(SUGGESTIONS_CACHE_KEY, JSON.stringify({ ts: Date.now(), items: list })).catch(() => {});
        }
      } catch {
        // leave empty on failure instead of fabricating suggestions
      } finally {
        if (mounted) setSuggestionsLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [isAdvisorOpen]);

  // Debounce history search
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchText.trim()), 320);
    return () => clearTimeout(t);
  }, [searchText]);

  const fetchHistory = useCallback(
    async (page = 1, append = false) => {
      setHistLoading(true);
      try {
        const params = new URLSearchParams({ page: String(page), limit: "15" });
        if (debouncedSearch) params.set("q", debouncedSearch);
        const res = await fetch(apiUrl(`/api/ai/conversations?${params.toString()}`));
        const json = await res.json();
        if (json?.ok) {
          const items = (json.conversations ?? []) as SavedConversation[];
          setHistory((prev) => (append ? [...prev, ...items] : items));
          setHistPage(json.pagination?.page ?? page);
          setHistHasMore(Boolean(json.pagination?.hasMore));
          setHistTotal(json.pagination?.total ?? items.length);
        }
      } catch {
        // ignore transient error
      } finally {
        setHistLoading(false);
      }
    },
    [debouncedSearch],
  );

  useEffect(() => {
    if (!isAdvisorOpen || (tab !== "history" && histTotal !== 0)) return;
    const timer = setTimeout(() => {
      void fetchHistory(1, false);
    }, 0);
    return () => clearTimeout(timer);
  }, [isAdvisorOpen, tab, fetchHistory, histTotal]);

  const send = useCallback(
    async (override?: string) => {
      const q = (override ?? input).trim();
      if (!q || inFlightRef.current) return;
      inFlightRef.current = true;

      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const prevTurns = threads;

      setTab("chat");
      setActiveRequestId(requestId);
      setCelebrating(false);
      setNoriPoked(false);
      resetIdleSleep();
      setThreads((prev) => [...prev, { question: q, response: null }]);
      if (!override) setInput("");
      setLoading(true);

      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

      try {
        const historyPayload = prevTurns.slice(-8).map((turn) => ({
          question: turn.question,
          response: turn.response?.narrative || "",
        }));

        const res = await fetch(apiUrl("/api/ai/advisor"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, history: historyPayload, requestId }),
        });

        let reply: AdvisorResponse;
        const ct = res.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
          const data = await res.json();
          reply = {
            narrative:
              typeof data?.narrative === "string"
                ? data.narrative
                : typeof data?.error === "string"
                  ? data.error
                  : JSON.stringify(data),
            artifacts: Array.isArray(data?.artifacts) ? data.artifacts : [],
          };
        } else {
          reply = { narrative: (await res.text()).trim() || "No response", artifacts: [] };
        }

        const runAt = new Date().toISOString();
        setThreads((prev) => {
          if (!prev.length) return prev;
          const next = [...prev];
          next[next.length - 1] = { ...next[next.length - 1], response: reply, runAt };
          return next;
        });

        if (reply.narrative.trim() && !reply.narrative.startsWith("Error:")) {
          setCelebrating(true);
          if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
          celebrateTimerRef.current = setTimeout(() => setCelebrating(false), NORI_CELEBRATE_MS);
        }

        if (reply.narrative.trim()) {
          const savedTurns = [...prevTurns, { question: q, response: reply, runAt }];
          fetch(apiUrl("/api/ai/memory"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              conversationId,
              question: q,
              response: reply,
              value: JSON.stringify(savedTurns),
              tags: ["chat", "advisor"],
            }),
          }).catch(() => {});
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setThreads((prev) => {
          if (!prev.length) return prev;
          const next = [...prev];
          next[next.length - 1] = {
            ...next[next.length - 1],
            response: { narrative: `Error: ${msg}`, artifacts: [] },
          };
          return next;
        });
      } finally {
        setLoading(false);
        setActiveRequestId(null);
        inFlightRef.current = false;
        resetIdleSleep();
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
      }
    },
    [input, threads, conversationId, resetIdleSleep],
  );

  const handleNewChat = () => {
    setConversationId(`chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    setThreads([]);
    setTab("chat");
  };

  const handleDeleteChat = async () => {
    if (!deleteTarget) return;
    try {
      await fetch(apiUrl(`/api/ai/memory?id=${encodeURIComponent(deleteTarget.id)}`), {
        method: "DELETE",
      });
      setHistory((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      setHistTotal((n) => Math.max(0, n - 1));
      setDeleteTarget(null);
      showToast("Conversation deleted");
    } catch {
      showToast("Failed to delete conversation", "error");
    }
  };

  const mdStyles = useMemo(
    () => ({
      body: { color: colors.textPrimary, fontFamily: "Inter", fontSize: 13.5, lineHeight: 21 },
      strong: { color: colors.textPrimary, fontWeight: "700" as const },
      paragraph: { marginTop: 0, marginBottom: 8 },
      heading2: { color: colors.textPrimary, fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" as const },
      bullet_list_icon: { color: colors.accent },
      code_inline: { backgroundColor: colors.bgElevated, color: colors.accent, borderRadius: 4, paddingHorizontal: 4 },
    }),
    [colors],
  );

  if (!isAdvisorOpen) return null;

  const containerStyle = [styles.root, Platform.OS === "android" ? { paddingBottom: androidKbHeight } : null];
  const SheetWrapper = Platform.OS === "ios" ? KeyboardAvoidingView : View;
  const wrapperProps = Platform.OS === "ios" ? { behavior: "padding" as const } : {};

  const activeQuip = pickNextQuip(NORI_CHAT_QUIPS, noriQuipIndex).quip;
  const latestTurnFailed = Boolean(threads.length && threads[threads.length - 1]?.response?.narrative?.startsWith("Error:"));
  const isTyping = input.trim().length > 0;
  const hour = new Date().getHours();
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

  return (
    <Modal visible={isAdvisorOpen} transparent animationType="slide" onRequestClose={closeAdvisor} statusBarTranslucent>
      <SheetWrapper style={containerStyle} {...wrapperProps}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.backdrop }]} onPress={closeAdvisor} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.bgCanvas,
              paddingBottom: androidKbHeight > 0 ? 10 : Math.max(insets.bottom + 14, 24),
              overflow: "hidden",
            },
          ]}
        >
          <GeminiAmbientGlow pulse={loading} style={{ height: 220 }} />
          <View style={[styles.handle, { backgroundColor: colors.dividerStrong }]} />

          {/* Header */}
          <View style={styles.header}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
              <NoriMascot
                size={52}
                mood={headerMood}
                showShadow={false}
                label={`Tap ${MASCOT_NAME} to cycle moods`}
                onPress={cycleNoriMood}
              />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={[styles.title, { color: colors.textPrimary }]}>{MASCOT_NAME}</Text>
                  <View style={[styles.moodPill, { backgroundColor: colors.accentContainer }]}>
                    <Text style={[styles.moodPillText, { color: colors.accentContainerText }]}>
                      {getNoriMoodLabel(headerMood)}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.subtitle, { color: colors.textMuted }]}>
                  {loading
                    ? "Checking your numbers…"
                    : celebrating
                      ? "Done! Here you go!"
                      : isTyping
                        ? "Ooh, listening…"
                        : "Your North Star guide · Tap Nori for moods"}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={closeAdvisor}
              accessibilityLabel={`Close ${MASCOT_NAME}`}
              style={[styles.closeBtn, { backgroundColor: colors.bgElevated }]}
            >
              <Feather name="x" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>

          {/* Current / History Switch */}
          <View style={styles.switchBar}>
            <View style={styles.switchLeft}>
              <Pressable
                onPress={() => setTab("chat")}
                style={[
                  styles.tabPill,
                  { backgroundColor: tab === "chat" ? colors.accentContainer : colors.bgElevated },
                ]}
              >
                <Text style={{ color: tab === "chat" ? colors.accentContainerText : colors.textSecondary, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                  Current
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setTab("history")}
                style={[
                  styles.tabPill,
                  { backgroundColor: tab === "history" ? colors.accentContainer : colors.bgElevated },
                ]}
              >
                <Text style={{ color: tab === "history" ? colors.accentContainerText : colors.textSecondary, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                  History ({histTotal})
                </Text>
              </Pressable>
            </View>
            <Pressable onPress={handleNewChat}>
              <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                + New chat
              </Text>
            </Pressable>
          </View>

          {tab === "chat" ? (
            <>
              <ScrollView
                ref={scrollRef}
                style={styles.threadScroll}
                contentContainerStyle={styles.threadContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {threads.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <NoriMascot
                      size={128}
                      mood={headerMood}
                      label={`Poke ${MASCOT_NAME} to cycle moods and tips`}
                      onPress={cycleNoriMood}
                    />
                    <View style={[styles.moodPill, { backgroundColor: colors.accentContainer }]}>
                      <Text style={[styles.moodPillText, { color: colors.accentContainerText }]}>
                        {getNoriMoodLabel(headerMood)}
                      </Text>
                    </View>
                    <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                      {getNoriGreeting(hour)}
                    </Text>
                    <Text style={[styles.emptySub, { color: colors.textMuted }]}>
                      {isTyping
                        ? "Ooh, looks like a great question — hit send when ready!"
                        : noriPoked
                          ? activeQuip.text
                          : isSleepy
                            ? "Zzz… just resting my eyes! Start typing or tap me to wake me up."
                            : "Tap me to see all my moods & tips, or ask about cashflow, goals, or reserves."}
                    </Text>

                    {suggestionsLoading ? (
                      <AdvisorSuggestionsSkeleton />
                    ) : suggestions.length > 0 ? (
                      <View style={styles.suggestStack}>
                        {suggestions.slice(0, 3).map((s) => (
                          <Pressable
                            key={s}
                            onPress={() => void send(s)}
                            style={({ pressed }) => [
                              styles.suggestCard,
                              { backgroundColor: colors.bgSurface, opacity: pressed ? 0.78 : 1 },
                            ]}
                          >
                            <Text style={[styles.suggestText, { color: colors.textPrimary }]}>
                              {s}
                            </Text>
                            <Feather name="arrow-up-right" size={16} color={colors.accent} />
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : (
                  threads.map((turn, idx) => (
                    <MotionReveal key={`${idx}-${turn.runAt ?? "p"}`} offsetY={8} style={{ gap: 10 }}>
                      <View style={[styles.userBubble, { backgroundColor: colors.bgElevated }]}>
                        <Text style={[styles.userText, { color: colors.textPrimary }]}>{turn.question}</Text>
                      </View>

                      {turn.response ? (
                        <View style={{ gap: 10 }}>
                          <View style={styles.assistantLabel}>
                            <NoriMascot
                              size={34}
                              mood={
                                turn.response.narrative.startsWith("Error:")
                                  ? "alert"
                                  : celebrating && idx === threads.length - 1
                                    ? "celebrating"
                                    : "happy"
                              }
                              animate={celebrating && idx === threads.length - 1}
                              showShadow={false}
                            />
                            <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                              {MASCOT_NAME}
                            </Text>
                          </View>
                          {turn.response.narrative ? (
                            <Markdown style={mdStyles}>{turn.response.narrative}</Markdown>
                          ) : null}
                          {Array.isArray(turn.response.artifacts) && turn.response.artifacts.length > 0 ? (
                            <ArtifactRenderer
                              artifacts={turn.response.artifacts}
                              onAction={(cmd) => void send(cmd)}
                              onSubmitForm={(cmd) => void send(cmd)}
                            />
                          ) : null}
                        </View>
                      ) : idx === threads.length - 1 && liveStatus ? (
                        <View style={[styles.statusCard, { backgroundColor: colors.bgSurface }]}>
                          <View style={styles.statusHead}>
                            <NoriMascot
                              size={52}
                              mood={getNoriStatusMood(liveStatus.phase)}
                              showShadow={false}
                            />
                            <Text style={[styles.statusMsg, { color: colors.textPrimary }]} numberOfLines={2}>
                              {liveStatus.message}
                            </Text>
                          </View>
                          {liveStatus.toolCalls.map((tc, i) => (
                            <View key={`${tc.name}-${i}`} style={styles.toolRow}>
                              <Feather
                                name={tc.done ? "check" : "database"}
                                size={12}
                                color={tc.done ? colors.pos : colors.accent}
                              />
                              <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 11, flex: 1 }}>
                                {toolLabel(tc.name)}
                              </Text>
                              {tc.done && tc.rowCount !== undefined ? (
                                <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 10 }}>
                                  {tc.rowCount} rows
                                </Text>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </MotionReveal>
                  ))
                )}
              </ScrollView>

              {/* Input bar */}
              <GeminiBorderRing radius={26} active={loading} gradientId="northAdvisorInputRing" style={{ marginTop: 4, marginBottom: 8 }}>
                <View style={[styles.inputBar, { backgroundColor: colors.bgSurface, marginTop: 0, marginBottom: 0 }]}>
                  <TextInput
                    value={input}
                    onChangeText={(text) => {
                      setInput(text);
                      setNoriPoked(false);
                      resetIdleSleep();
                    }}
                    placeholder={`Ask ${MASCOT_NAME}...`}
                    placeholderTextColor={colors.textMuted}
                    style={[styles.textInput, { color: colors.textPrimary }]}
                    onSubmitEditing={() => void send()}
                    returnKeyType="send"
                    editable={!loading}
                  />
                  <Pressable
                    disabled={loading || !input.trim()}
                    onPress={() => void send()}
                    style={[
                      styles.sendBtn,
                      {
                        backgroundColor: input.trim() && !loading ? colors.ctaBg : colors.bgHighest,
                      },
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : (
                      <Feather
                        name="arrow-up"
                        size={16}
                        color={input.trim() ? colors.ctaText : colors.textMuted}
                      />
                    )}
                  </Pressable>
                </View>
              </GeminiBorderRing>
            </>
          ) : (
            <View style={{ flex: 1, gap: 12 }}>
              <View style={[styles.searchBox, { backgroundColor: colors.bgElevated }]}>
                <Feather name="search" size={14} color={colors.textMuted} />
                <TextInput
                  value={searchText}
                  onChangeText={setSearchText}
                  placeholder="Search saved conversations..."
                  placeholderTextColor={colors.textMuted}
                  style={[styles.searchInput, { color: colors.textPrimary }]}
                />
                {searchText ? (
                  <Pressable onPress={() => setSearchText("")}>
                    <Feather name="x" size={14} color={colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              <FlatList
                data={history}
                keyExtractor={(item) => item.id}
                contentContainerStyle={{ paddingBottom: 16 }}
                onEndReached={() => {
                  if (histHasMore && !histLoading) void fetchHistory(histPage + 1, true);
                }}
                onEndReachedThreshold={0.4}
                ListEmptyComponent={
                  histLoading ? (
                    <AdvisorHistorySkeleton />
                  ) : (
                    <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12, textAlign: "center", marginTop: 32 }}>
                      No saved conversations yet.
                    </Text>
                  )
                }
                renderItem={({ item }) => (
                  <View style={[styles.histRow, { borderBottomColor: colors.divider, backgroundColor: colors.bgElevated }]}>
                    <Pressable
                      onPress={() => {
                        setThreads(parseTurns(item.value));
                        setConversationId(item.key.replace(/^chat:/, ""));
                        setTab("chat");
                        showToast("Loaded conversation");
                      }}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }} numberOfLines={1}>
                        {item.name || "AI Conversation"}
                      </Text>
                      <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11, marginTop: 2 }}>
                        {item.updatedAt
                          ? new Date(item.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
                          : ""}
                        {item.expiryLabel ? ` · ${item.expiryLabel}` : ""}
                      </Text>
                    </Pressable>
                    <Pressable onPress={() => setDeleteTarget(item)} style={{ padding: 6 }}>
                      <Feather name="trash-2" size={15} color={colors.neg} />
                    </Pressable>
                  </View>
                )}
              />
            </View>
          )}
        </View>
      </SheetWrapper>

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Delete Conversation"
        description={`Delete "${deleteTarget?.name || "this conversation"}"?`}
        onConfirm={() => void handleDeleteChat()}
        onCancel={() => setDeleteTarget(null)}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  sheet: { height: "88%", borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, gap: 12 },
  handle: { width: 36, height: 4, borderRadius: 999, alignSelf: "center", marginTop: 10 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  title: { fontFamily: "Hanken Grotesk", fontSize: 17, fontWeight: "600" },
  moodPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  moodPillText: { fontFamily: "Inter", fontSize: 10, fontWeight: "700" },
  subtitle: { fontFamily: "Inter", fontSize: 11, marginTop: 1 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  switchBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  switchLeft: { flexDirection: "row", gap: 6 },
  tabPill: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999 },
  threadScroll: { flex: 1 },
  threadContent: { gap: 16, paddingBottom: 16 },
  emptyWrap: { alignItems: "center", justifyContent: "center", paddingTop: 28, gap: 10 },
  emptyTitle: { fontFamily: "Hanken Grotesk", fontSize: 17, fontWeight: "600", marginTop: 2 },
  emptySub: { fontFamily: "Inter", fontSize: 12, textAlign: "center", maxWidth: 280, lineHeight: 18 },
  suggestStack: { width: "100%", gap: 10, marginTop: 14 },
  suggestCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  suggestText: { flex: 1, fontFamily: "Inter", fontSize: 13, fontWeight: "500", lineHeight: 19 },
  userBubble: { alignSelf: "flex-end", maxWidth: "85%", borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  userText: { fontFamily: "Inter", fontSize: 13.5, lineHeight: 20 },
  assistantLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusCard: { borderRadius: 18, padding: 14, gap: 8 },
  statusHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  statusMsg: { fontFamily: "Inter", fontSize: 12, fontWeight: "500", flex: 1 },
  toolRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 6 },
  inputBar: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 999,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    marginTop: 4,
    marginBottom: 8,
    gap: 8,
  },
  textInput: { flex: 1, fontFamily: "Inter", fontSize: 13, paddingVertical: 6 },
  sendBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  searchBox: { height: 42, borderRadius: 21, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 8 },
  searchInput: { flex: 1, fontFamily: "Inter", fontSize: 13, paddingVertical: 0 },
  histRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderRadius: 12, marginBottom: 6, gap: 10 },
});

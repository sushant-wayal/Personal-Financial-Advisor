import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { apiUrl } from "../../lib/apiBaseUrl";
import { formatCurrencyAmount, useCurrency } from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import {
  RangeSlider,
  TonalCard,
  TonalSub,
  formatCompactINR,
  useToast,
} from "../ui/NorthPrimitives";
import { CycleSkeleton } from "../ui/NorthSkeletons";

type EquityBreakdown = {
  nifty50: { amount: number; pctOfEquity: number; minAmount?: number };
  niftyNext50: { amount: number; pctOfEquity: number; minAmount?: number };
  midcap: { amount: number; pctOfEquity: number; minAmount?: number };
};

type Suggestion = {
  status?: string;
  phase?: string;
  phaseLabel?: string;
  cycleDays?: number;
  rawSurplus?: number;
  smoothedSurplus?: number;
  investableRate?: number;
  baseInvestable?: number;
  totalInvestable?: number;
  maxInvestable?: number;
  streak?: number;
  belowMinThreshold?: boolean;
  investedAt?: string;
  nextSuggestionIn?: number;
  buckets?: {
    equity: { suggested: number; final: number; minAmount?: number; breakdown?: EquityBreakdown };
    debt: { suggested: number; final: number; minAmount?: number };
    gold: { suggested: number; final: number; minAmount?: number };
  };
};

type HistoryItem = {
  id: string;
  phase: string;
  totalInvested: number;
  equity: number;
  debt: number;
  gold: number;
  investedAt: string;
};

function computeEquitySplit(equity: number, suggestion: Suggestion | null) {
  const serverBreakdown = suggestion?.buckets?.equity?.breakdown;
  const n50Pct = serverBreakdown?.nifty50?.pctOfEquity ?? 60;
  const nn50Pct = serverBreakdown?.niftyNext50?.pctOfEquity ?? 20;
  const mcPct = serverBreakdown?.midcap?.pctOfEquity ?? 20;

  if (equity === suggestion?.buckets?.equity?.final && serverBreakdown) {
    return {
      nifty50: serverBreakdown.nifty50.amount,
      niftyNext50: serverBreakdown.niftyNext50.amount,
      midcap: serverBreakdown.midcap.amount,
      n50Pct,
      nn50Pct,
      mcPct,
    };
  }

  let nifty50 = 0;
  let niftyNext50 = 0;
  let midcap = 0;

  if (equity >= 500) {
    const rawN50 = Math.floor(equity * (n50Pct / 100));
    const rawNn50 = Math.floor(equity * (nn50Pct / 100));
    const rawMc = Math.floor(equity * (mcPct / 100));
    const rem = equity - (rawN50 + rawNn50 + rawMc);
    const candidates = [
      { key: "n50", weight: n50Pct, amt: rawN50 + rem },
      { key: "nn50", weight: nn50Pct, amt: rawNn50 },
      { key: "mc", weight: mcPct, amt: rawMc },
    ];
    const viable = candidates.filter((c) => c.amt >= 500);
    if (viable.length === 3) {
      nifty50 = candidates[0].amt;
      niftyNext50 = candidates[1].amt;
      midcap = candidates[2].amt;
    } else if (viable.length === 2) {
      const sumW = viable.reduce((s, c) => s + c.weight, 0);
      const a0 = Math.floor(equity * (viable[0].weight / sumW));
      const a1 = equity - a0;
      if (viable.some((c) => c.key === "n50")) nifty50 = viable[0].key === "n50" ? a0 : a1;
      if (viable.some((c) => c.key === "nn50")) niftyNext50 = viable[0].key === "nn50" ? a0 : a1;
      if (viable.some((c) => c.key === "mc")) midcap = viable[0].key === "mc" ? a0 : a1;
    } else {
      nifty50 = equity;
    }
  }
  return { nifty50, niftyNext50, midcap, n50Pct, nn50Pct, mcPct };
}

export function CycleTab() {
  const router = useRouter();
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();
  const { showToast } = useToast();
  const { showError, showWarning } = useAlert();

  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [equity, setEquity] = useState(0);
  const [debt, setDebt] = useState(0);
  const [gold, setGold] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(apiUrl("/api/investments"));
      const data = await res.json();
      if (data?.ok) {
        const s = (data.suggestion ?? null) as Suggestion | null;
        setSuggestion(s);
        if (s?.buckets) {
          setEquity(s.buckets.equity?.final ?? 0);
          setDebt(s.buckets.debt?.final ?? 0);
          setGold(s.buckets.gold?.final ?? 0);
        }
        if (Array.isArray(data.history)) {
          setHistory(data.history);
        }
      }
    } catch (e) {
      showError("Load Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const isInvested = suggestion?.status === "INVESTED";
  const maxAllowed = Math.max(0, suggestion?.maxInvestable ?? 0);
  const totalAllocated = equity + debt + gold;
  const isOverCap = totalAllocated > maxAllowed;
  const split = computeEquitySplit(equity, suggestion);

  const handleSave = async () => {
    if (isOverCap) {
      showWarning("Cap Exceeded", `Reduce total allocation below ${formatCurrencyAmount(maxAllowed, currencyCode)}.`);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(apiUrl("/api/investments"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equity, debt, gold }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to save allocation");
      showToast("Custom allocation saved", "success");
      void load();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      const res = await fetch(apiUrl("/api/investments/reset"), { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to reset");
      showToast("Cycle defaults restored");
      void load();
    } catch (e) {
      showError("Reset Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleInvest = async () => {
    if (isOverCap || totalAllocated <= 0) {
      showWarning("Check Allocation", "Enter a positive allocation within the liquid cap.");
      return;
    }
    setBusy(true);
    try {
      await fetch(apiUrl("/api/investments"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equity, debt, gold }),
      });
      const res = await fetch(apiUrl("/api/investments/invest"), { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to mark invested");
      showToast("Cycle marked invested", "success");
      void load();
    } catch (e) {
      showError("Action Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !suggestion) {
    return <CycleSkeleton />;
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
          tintColor={colors.accent}
        />
      }
    >
      {suggestion?.belowMinThreshold && !isInvested ? (
        <TonalCard style={[styles.warnCard, { backgroundColor: colors.warnSoft }]}>
          <Text style={{ color: colors.warn, fontFamily: "Inter", fontSize: 12, lineHeight: 17 }}>
            Smoothed surplus ({formatCurrencyAmount(suggestion.smoothedSurplus ?? 0, currencyCode)}) is below ₹500 minimum threshold.
          </Text>
        </TonalCard>
      ) : null}

      <TonalCard style={styles.card}>
        <View style={styles.headRow}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={[styles.phaseText, { color: colors.textPrimary }]} numberOfLines={1}>
              {suggestion?.phaseLabel || suggestion?.phase || "—"}
            </Text>
            {typeof suggestion?.cycleDays === "number" ? (
              <Text style={[styles.cycleSubText, { color: colors.textMuted }]}>
                {suggestion.cycleDays}d cycle
              </Text>
            ) : null}
          </View>
          {suggestion?.streak ? (
            <View style={[styles.streakPill, { backgroundColor: colors.posSoft }]}>
              <Text style={[styles.streakText, { color: colors.pos }]}>{suggestion.streak} streak</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.totalRow}>
          <Text style={[styles.totalVal, { color: isOverCap ? colors.neg : colors.textPrimary }]}>
            {formatCurrencyAmount(totalAllocated, currencyCode)}
          </Text>
          <Text style={[styles.capText, { color: colors.textMuted }]}>
            Cap {formatCurrencyAmount(maxAllowed, currencyCode)}
          </Text>
        </View>
        {isOverCap ? (
          <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 11 }}>
            Over cap by {formatCurrencyAmount(totalAllocated - maxAllowed, currencyCode)}
          </Text>
        ) : null}

        {isInvested ? (
          <View style={[styles.investedBanner, { backgroundColor: colors.posSoft }]}>
            <Feather name="check-circle" size={16} color={colors.pos} />
            <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 12, flex: 1 }}>
              Invested on{" "}
              {suggestion?.investedAt
                ? new Date(suggestion.investedAt).toLocaleDateString("en-IN")
                : "this cycle"}
              {typeof suggestion?.nextSuggestionIn === "number"
                ? `. Next cycle in ${suggestion.nextSuggestionIn} days.`
                : "."}
            </Text>
          </View>
        ) : null}

        {/* Sliders + exact numeric inputs */}
        <View style={[styles.bucketsWrap, { borderTopColor: colors.divider }]}>
          {[
            { label: "Equity Mutual Funds", val: equity, set: setEquity, max: Math.max(1000, maxAllowed) },
            { label: "Debt / Stability", val: debt, set: setDebt, max: Math.max(1000, maxAllowed) },
            { label: "Gold / Hedge", val: gold, set: setGold, max: Math.max(1000, maxAllowed) },
          ].map((b) => (
            <View key={b.label} style={{ gap: 6 }}>
              <View style={styles.bucketTop}>
                <Text style={[styles.bucketLabel, { color: colors.textSecondary }]}>{b.label}</Text>
                <View style={[styles.numWrap, { backgroundColor: colors.bgElevated }]}>
                  <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12 }}>
                    {currencySymbol}
                  </Text>
                  <TextInput
                    editable={!isInvested}
                    value={String(b.val)}
                    onChangeText={(t) => {
                      const n = parseInt(t.replace(/[^\d]/g, ""), 10);
                      b.set(Number.isFinite(n) ? n : 0);
                    }}
                    keyboardType="numeric"
                    style={[styles.numInput, { color: colors.textPrimary }]}
                  />
                </View>
              </View>
              <RangeSlider
                value={Math.min(b.max, b.val)}
                min={0}
                max={b.max}
                step={500}
                disabled={isInvested}
                onChange={(v) => b.set(v)}
              />
            </View>
          ))}
        </View>

        {/* Equity Sub-Split */}
        <View style={[styles.subSplitWrap, { borderTopColor: colors.divider }]}>
          {[
            { label: `Nifty 50 (${split.n50Pct}%)`, val: split.nifty50 },
            { label: `Next 50 (${split.nn50Pct}%)`, val: split.niftyNext50 },
            { label: `Midcap (${split.mcPct}%)`, val: split.midcap },
          ].map((s) => (
            <TonalSub key={s.label} style={styles.subBox}>
              <Text style={[styles.subBoxLabel, { color: colors.textMuted }]} numberOfLines={1}>
                {s.label}
              </Text>
              <Text style={[styles.subBoxVal, { color: colors.textPrimary }]}>
                {formatCompactINR(s.val, currencyCode)}
              </Text>
            </TonalSub>
          ))}
        </View>

        {!isInvested ? (
          <View style={styles.actionsWrap}>
            <View style={styles.twoCol}>
              <Pressable
                disabled={busy}
                onPress={() => void handleReset()}
                style={[styles.secBtn, { backgroundColor: colors.bgElevated, flex: 1 }]}
              >
                <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                  Reset
                </Text>
              </Pressable>
              <Pressable
                disabled={busy || isOverCap}
                onPress={() => void handleSave()}
                style={[styles.secBtn, { backgroundColor: colors.bgElevated, flex: 1, opacity: isOverCap ? 0.5 : 1 }]}
              >
                <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                  Save Split
                </Text>
              </Pressable>
            </View>
            <Pressable
              disabled={busy || isOverCap || totalAllocated <= 0}
              onPress={() => void handleInvest()}
              style={[
                styles.ctaBtn,
                {
                  backgroundColor: isOverCap || totalAllocated <= 0 ? colors.bgElevated : colors.ctaBg,
                  opacity: busy ? 0.65 : 1,
                },
              ]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.ctaText} />
              ) : (
                <Text
                  style={[
                    styles.ctaBtnText,
                    { color: isOverCap || totalAllocated <= 0 ? colors.textMuted : colors.ctaText },
                  ]}
                >
                  Mark Cycle Invested
                </Text>
              )}
            </Pressable>
          </View>
        ) : null}
      </TonalCard>

      {/* Engine Computation Summary */}
      <TonalCard style={styles.card}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Computation</Text>
        <View style={styles.kvRow}>
          <Text style={[styles.kvKey, { color: colors.textMuted }]}>Raw cycle surplus</Text>
          <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
            {typeof suggestion?.rawSurplus === "number" ? formatCurrencyAmount(suggestion.rawSurplus, currencyCode) : "—"}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvKey, { color: colors.textMuted }]}>Smoothed surplus (70/30)</Text>
          <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
            {typeof suggestion?.smoothedSurplus === "number" ? formatCurrencyAmount(suggestion.smoothedSurplus, currencyCode) : "—"}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvKey, { color: colors.textMuted }]}>Investable rate</Text>
          <Text style={[styles.kvVal, { color: colors.accent }]}>
            {typeof suggestion?.investableRate === "number" ? `${suggestion.investableRate}%` : "—"}
          </Text>
        </View>
      </TonalCard>

      {/* Inline Invested History */}
      <View style={styles.histHead}>
        <Text style={[styles.histTitle, { color: colors.textMuted }]}>Invested history</Text>
        <Pressable onPress={() => router.push("/investment-history")}>
          <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
            All ({history.length})
          </Text>
        </Pressable>
      </View>

      {history.length === 0 ? (
        <TonalCard style={{ padding: 18, alignItems: "center" }}>
          <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12 }}>
            No completed cycles recorded yet.
          </Text>
        </TonalCard>
      ) : (
        <TonalCard style={styles.listCard}>
          {history.slice(0, 5).map((h, idx) => (
            <View
              key={h.id}
              style={[
                styles.histRow,
                idx < Math.min(history.length, 5) - 1
                  ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                  : null,
              ]}
            >
              <View style={styles.histRowTop}>
                <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                  {(() => {
                    const d = new Date(h.investedAt);
                    return `${d.toLocaleDateString("en-IN", { month: "long" })}, ${d.getFullYear()}`;
                  })()}
                </Text>
                <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                  {formatCurrencyAmount(h.totalInvested, currencyCode)}
                </Text>
              </View>
              <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"] }}>
                Equity {formatCompactINR(h.equity, currencyCode)} · Debt {formatCompactINR(h.debt, currencyCode)} · Gold {formatCompactINR(h.gold, currencyCode)}
              </Text>
            </View>
          ))}
        </TonalCard>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  content: { paddingBottom: 120, gap: 14 },
  warnCard: { padding: 14, borderRadius: 16 },
  card: { padding: 18, gap: 12 },
  headRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  phaseText: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  cycleSubText: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  streakPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, flexShrink: 0 },
  streakText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  totalRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  totalVal: { fontFamily: "Inter", fontSize: 28, fontWeight: "400", letterSpacing: -0.6, fontVariant: ["tabular-nums"] },
  capText: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  investedBanner: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderRadius: 14 },
  bucketsWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, gap: 14 },
  bucketTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  bucketLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "500", flex: 1 },
  numWrap: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, height: 34, borderRadius: 12, minWidth: 96 },
  numInput: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", minWidth: 64, textAlign: "right", fontVariant: ["tabular-nums"], paddingVertical: 0 },
  subSplitWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, flexDirection: "row", gap: 8 },
  subBox: { flex: 1, paddingVertical: 10, paddingHorizontal: 8, alignItems: "center", gap: 2 },
  subBoxLabel: { fontFamily: "Inter", fontSize: 10 },
  subBoxVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  actionsWrap: { gap: 8, marginTop: 4 },
  twoCol: { flexDirection: "row", gap: 8 },
  secBtn: { height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  ctaBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  ctaBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  sectionTitle: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  kvRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  kvKey: { fontFamily: "Inter", fontSize: 12 },
  kvVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  histHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 4 },
  histTitle: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  listCard: { overflow: "hidden" },
  histRow: { paddingHorizontal: 16, paddingVertical: 14, gap: 4 },
  histRowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
});

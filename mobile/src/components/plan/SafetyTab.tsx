import React, { useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { apiUrl } from "../../lib/apiBaseUrl";
import { clearClientCache } from "../../lib/clientCache";
import { formatCurrencyAmount, useCurrency } from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import type { EmergencyFundData } from "../../types/goal";
import {
  EmptyStateCard,
  TonalCard,
  TonalSub,
  formatCompactINR,
  formatSplitAmount,
  progressColor,
  progressSoftColor,
  useToast,
} from "../ui/NorthPrimitives";
import { SafetySkeleton } from "../ui/NorthSkeletons";

export function SafetyTab({
  ef,
  loading,
  refreshing,
  onRefresh,
  onUpdated,
}: {
  ef?: EmergencyFundData | null;
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onUpdated: () => void;
}) {
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [expanded, setExpanded] = useState(false);
  const [savingTxId, setSavingTxId] = useState<string | null>(null);

  const handleOverride = async (txId: string, merchant: string, classification: string) => {
    setSavingTxId(txId);
    try {
      const res = await fetch(apiUrl("/api/emergency-fund/overrides"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txId, classification }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Failed to save override");
      }
      clearClientCache();
      const label =
        classification === "INCLUDE_VARIABLE"
          ? "kept in variable burn"
          : classification === "EXCLUDE_DEPOSIT"
            ? "marked as deposit"
            : "excluded as one-time";
      showToast(`${merchant}: ${label}`, "success");
      onUpdated();
    } catch (e) {
      showError("Override Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSavingTxId(null);
    }
  };

  if (loading && !ef) {
    return <SafetySkeleton />;
  }

  if (!ef) {
    return (
      <EmptyStateCard
        icon="shield"
        message="Emergency fund status is unavailable."
        actionLabel="Retry"
        onAction={onRefresh}
      />
    );
  }

  const pct = Math.min(100, Math.max(0, Math.round(ef.progressPct || 0)));
  const split = formatSplitAmount(ef.savedAmount || 0, currencyCode);
  const isComplete = ef.isComplete || pct >= 100;
  const breakdown = ef.efBreakdown;
  const monthsCovered =
    ef.avgMonthlyExpenses > 0 ? (ef.savedAmount / ef.avgMonthlyExpenses).toFixed(1) : "0.0";
  const etaStr = ef.estimatedCompletionDate
    ? new Date(ef.estimatedCompletionDate).toLocaleDateString("en-IN", { month: "short", year: "numeric" })
    : null;
  const essentialBurn = breakdown?.essentialMonthlyBurnRate ?? 0;
  const essentialMonthsCovered =
    essentialBurn > 0 ? (ef.savedAmount / essentialBurn).toFixed(1) : null;
  const reviewCandidates = breakdown?.reviewCandidates ?? [];

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
      }
    >
      {/* Hero Emergency Reserve */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Emergency fund</Text>
          <View
            style={[
              styles.badge,
              { backgroundColor: progressSoftColor(pct, colors) },
            ]}
          >
            <Text style={[styles.badgeText, { color: progressColor(pct, colors) }]}>
              {pct}% · {monthsCovered} mo
            </Text>
          </View>
        </View>
        <View style={styles.amountRow}>
          <Text style={[styles.prefix, { color: colors.textMuted }]}>{split.prefix}</Text>
          <Text style={[styles.digits, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit>
            {split.digits}
          </Text>
        </View>
        <Text style={[styles.subMeta, { color: colors.textMuted }]}>
          Target {formatCurrencyAmount(ef.targetAmount, currencyCode)} ({ef.targetMonths}m)
          {isComplete ? " · Fully funded" : etaStr ? ` · ETA ${etaStr}` : ""}
        </Text>
        {!isComplete && ef.shortfall > 0 ? (
          <Text style={[styles.subMeta, { color: colors.textSecondary }]}>
            Shortfall {formatCurrencyAmount(ef.shortfall, currencyCode)}
            {ef.monthsToComplete ? ` · ${ef.monthsToComplete} mo left` : ""}
          </Text>
        ) : null}
        <View style={[styles.track, { backgroundColor: colors.bgSurface }]}>
          <View
            style={[
              styles.fill,
              { width: `${pct}%`, backgroundColor: progressColor(pct, colors) },
            ]}
          />
        </View>
        {!isComplete ? (
          <View style={[styles.modePill, { backgroundColor: colors.bgSurface }]}>
            <Text style={[styles.modeText, { color: colors.textSecondary }]}>
              {ef.goalsRatio && ef.goalsRatio > 0 && typeof ef.efRatio === "number"
                ? `Dual-track: ${Math.round(ef.efRatio * 100)}% EF / ${Math.round(ef.goalsRatio * 100)}% Goals`
                : "Strict mode: 100% EF drip until funded"}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Burn Calibration Card */}
      <TonalCard style={styles.card}>
        <View style={styles.cardHead}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Burn calibration</Text>
          <Text style={[styles.cardMeta, { color: colors.textMuted }]}>
            {breakdown ? `${breakdown.confidence.score}% ${breakdown.confidence.level}` : ""}
            {ef.efStrategy ? ` · ${ef.efStrategy.replace(/_/g, " ")}` : ""}
          </Text>
        </View>

        <View style={styles.twoCol}>
          <TonalSub style={styles.burnBox}>
            <Text style={[styles.burnLabel, { color: colors.textMuted }]}>Normalized burn</Text>
            <Text style={[styles.burnVal, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(ef.avgMonthlyExpenses, currencyCode)}
            </Text>
            <Text style={[styles.burnHint, { color: colors.textMuted }]}>
              {isComplete ? "Target met" : etaStr ? `ETA ${etaStr}` : `${ef.targetMonths}m basis`}
            </Text>
          </TonalSub>
          <TonalSub style={styles.burnBox}>
            <Text style={[styles.burnLabel, { color: colors.textMuted }]}>Essential burn</Text>
            <Text style={[styles.burnVal, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(essentialBurn, currencyCode)}
            </Text>
            <Text style={[styles.burnHint, { color: colors.pos }]}>
              {essentialMonthsCovered ? `${essentialMonthsCovered} mo covered` : "Reference"}
            </Text>
          </TonalSub>
        </View>

        {breakdown ? (
          <>
            <Pressable
              onPress={() => setExpanded((v) => !v)}
              style={[styles.expandBtn, { borderTopColor: colors.divider }]}
            >
              <Text style={[styles.expandText, { color: colors.textSecondary }]}>
                Detailed burn breakdown
              </Text>
              <Feather
                name={expanded ? "chevron-up" : "chevron-down"}
                size={16}
                color={colors.textSecondary}
              />
            </Pressable>

            {expanded ? (
              <View style={styles.breakdownWrap}>
                {/* Recurring */}
                <View style={styles.bkSection}>
                  <View style={styles.bkHead}>
                    <Text style={[styles.bkTitle, { color: colors.accent }]}>Recurring commitments</Text>
                    <Text style={[styles.bkTotal, { color: colors.textPrimary }]}>
                      {formatCurrencyAmount(breakdown.recurringMonthlyCommitments, currencyCode)}/mo
                    </Text>
                  </View>
                  <View style={[styles.bkList, { borderLeftColor: colors.dividerStrong }]}>
                    {breakdown.recurringItems.length === 0 ? (
                      <Text style={[styles.bkEmpty, { color: colors.textMuted }]}>None detected yet.</Text>
                    ) : (
                      breakdown.recurringItems.map((item) => (
                        <View key={item.id} style={styles.bkRow}>
                          <Text style={[styles.bkName, { color: colors.textSecondary }]} numberOfLines={1}>
                            {item.merchant} ({item.interval})
                          </Text>
                          <Text style={[styles.bkVal, { color: colors.textPrimary }]}>
                            {formatCurrencyAmount(Math.round(item.monthlyEquivalent), currencyCode)}
                          </Text>
                        </View>
                      ))
                    )}
                  </View>
                </View>

                {/* Smoothed Variable */}
                <View style={styles.bkSection}>
                  <View style={styles.bkHead}>
                    <Text style={[styles.bkTitle, { color: colors.pos }]}>Smoothed variables</Text>
                    <Text style={[styles.bkTotal, { color: colors.textPrimary }]}>
                      {formatCurrencyAmount(breakdown.normalizedVariableMonthlyExpenses, currencyCode)}/mo
                    </Text>
                  </View>
                  <View style={[styles.bkList, { borderLeftColor: colors.dividerStrong }]}>
                    {breakdown.variableCategoryBreakdown.length === 0 ? (
                      <Text style={[styles.bkEmpty, { color: colors.textMuted }]}>Using baseline.</Text>
                    ) : (
                      breakdown.variableCategoryBreakdown.map((cat) => (
                        <View key={cat.category} style={styles.bkRow}>
                          <Text style={[styles.bkName, { color: colors.textSecondary }]} numberOfLines={1}>
                            {cat.category}
                          </Text>
                          <Text style={[styles.bkVal, { color: colors.textPrimary }]}>
                            {formatCurrencyAmount(Math.round(cat.monthlyAverage), currencyCode)}
                          </Text>
                        </View>
                      ))
                    )}
                  </View>
                </View>

                {/* Excluded */}
                <View style={styles.bkSection}>
                  <View style={styles.bkHead}>
                    <Text style={[styles.bkTitle, { color: colors.textMuted }]}>Excluded (6m window)</Text>
                    <Text style={[styles.bkTotal, { color: colors.textMuted }]}>
                      {formatCompactINR(breakdown.totalExcludedAmount, currencyCode)}
                    </Text>
                  </View>
                  <View style={[styles.bkList, { borderLeftColor: colors.divider }]}>
                    {breakdown.excludedSummary.length === 0 ? (
                      <Text style={[styles.bkEmpty, { color: colors.textMuted }]}>No exclusions.</Text>
                    ) : (
                      breakdown.excludedSummary.map((ex) => (
                        <View key={ex.reason} style={styles.bkRow}>
                          <Text style={[styles.bkName, { color: colors.textMuted }]} numberOfLines={1}>
                            {ex.label} ({ex.count})
                          </Text>
                          <Text style={[styles.bkVal, { color: colors.textMuted }]}>
                            {formatCompactINR(ex.totalAmount, currencyCode)}
                          </Text>
                        </View>
                      ))
                    )}
                  </View>
                </View>

                {breakdown.confidence.reasons.length > 0 ? (
                  <Text style={[styles.confNote, { color: colors.textMuted }]}>
                    {breakdown.confidence.reasons.join(" ")}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}
      </TonalCard>

      {/* Review Candidates */}
      <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>Review burn outliers</Text>
      {reviewCandidates.length === 0 ? (
        <TonalCard style={styles.emptyReview}>
          <Text style={[styles.emptyReviewText, { color: colors.textMuted }]}>
            All burn-rate outliers reviewed.
          </Text>
        </TonalCard>
      ) : (
        <TonalCard style={styles.listCard}>
          {reviewCandidates.map((cand, idx) => {
            const busy = savingTxId === cand.txId;
            return (
              <View
                key={cand.txId}
                style={[
                  styles.reviewRow,
                  idx < reviewCandidates.length - 1
                    ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                    : null,
                ]}
              >
                <View>
                  <Text style={[styles.reviewMerchant, { color: colors.textPrimary }]}>
                    {cand.merchant}
                  </Text>
                  <Text style={[styles.reviewMeta, { color: colors.textMuted }]}>
                    {formatCurrencyAmount(cand.amount, currencyCode)} · {cand.reasonLabel}
                  </Text>
                </View>
                <View style={styles.reviewBtns}>
                  <Pressable
                    disabled={busy}
                    onPress={() => void handleOverride(cand.txId, cand.merchant, "INCLUDE_VARIABLE")}
                    style={[styles.overrideBtn, { backgroundColor: colors.bgElevated }]}
                  >
                    <Text style={[styles.overrideText, { color: colors.textPrimary }]}>Keep</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    onPress={() => void handleOverride(cand.txId, cand.merchant, "EXCLUDE_DEPOSIT")}
                    style={[styles.overrideBtn, { backgroundColor: colors.bgElevated }]}
                  >
                    <Text style={[styles.overrideText, { color: colors.accent }]}>Deposit</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    onPress={() => void handleOverride(cand.txId, cand.merchant, "EXCLUDE_ONE_TIME")}
                    style={[styles.overrideBtn, { backgroundColor: colors.bgElevated }]}
                  >
                    <Text style={[styles.overrideText, { color: colors.warn }]}>One-time</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </TonalCard>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  content: { paddingBottom: 120, gap: 16 },
  hero: { paddingHorizontal: 4, gap: 4 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  labelMuted: { fontFamily: "Inter", fontSize: 12, fontWeight: "500" },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  amountRow: { flexDirection: "row", alignItems: "baseline", gap: 4, marginTop: 2 },
  prefix: { fontFamily: "Inter", fontSize: 20, fontVariant: ["tabular-nums"] },
  digits: { fontFamily: "Inter", fontSize: 36, fontWeight: "400", letterSpacing: -0.9, fontVariant: ["tabular-nums"] },
  subMeta: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, overflow: "hidden", marginTop: 10 },
  fill: { height: "100%", borderRadius: 3 },
  modePill: { alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, marginTop: 6 },
  modeText: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  card: { padding: 18, gap: 12 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  cardMeta: { fontFamily: "Inter", fontSize: 11 },
  twoCol: { flexDirection: "row", gap: 10 },
  burnBox: { flex: 1, padding: 14, gap: 3 },
  burnLabel: { fontFamily: "Inter", fontSize: 11 },
  burnVal: { fontFamily: "Inter", fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] },
  burnHint: { fontFamily: "Inter", fontSize: 10, fontVariant: ["tabular-nums"] },
  expandBtn: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  expandText: { fontFamily: "Inter", fontSize: 12, fontWeight: "500" },
  breakdownWrap: { gap: 14, paddingTop: 4 },
  bkSection: { gap: 6 },
  bkHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  bkTitle: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  bkTotal: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  bkList: { borderLeftWidth: 1.5, paddingLeft: 10, gap: 5 },
  bkRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  bkName: { fontFamily: "Inter", fontSize: 11, flex: 1 },
  bkVal: { fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"] },
  bkEmpty: { fontFamily: "Inter", fontSize: 11 },
  confNote: { fontFamily: "Inter", fontSize: 11, lineHeight: 16 },
  sectionLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", paddingHorizontal: 4 },
  emptyReview: { padding: 16, alignItems: "center" },
  emptyReviewText: { fontFamily: "Inter", fontSize: 12 },
  listCard: { overflow: "hidden" },
  reviewRow: { padding: 16, gap: 10 },
  reviewMerchant: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  reviewMeta: { fontFamily: "Inter", fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
  reviewBtns: { flexDirection: "row", gap: 8 },
  overrideBtn: { flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: "center" },
  overrideText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
});

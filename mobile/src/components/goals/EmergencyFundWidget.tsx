import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { EmergencyFundData } from "../../types/goal";
import { formatCurrencyAmount, useCurrency } from "../../providers/CurrencyProvider";
import { Skeleton } from "../LoadingSkeleton";
import { apiUrl } from "../../lib/apiBaseUrl";

export interface EmergencyFundWidgetProps {
  ef?: EmergencyFundData | null;
  currencyCode?: string;
  onUpdated?: () => void;
}

export function EmergencyFundWidget({ ef, currencyCode, onUpdated }: EmergencyFundWidgetProps) {
  const { currencyCode: activeCurrency } = useCurrency();
  const effectiveCurrency = currencyCode ?? activeCurrency;
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [savingTxId, setSavingTxId] = useState<string | null>(null);

  const formatCurrency = (value?: number | null) => {
    return formatCurrencyAmount(Number(value ?? 0), effectiveCurrency);
  };

  async function handleReviewAction(txId: string, classification: string) {
    setSavingTxId(txId);
    try {
      const res = await fetch(apiUrl("/api/emergency-fund/overrides"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txId, classification }),
      });
      if (res.ok) {
        onUpdated?.();
      }
    } finally {
      setSavingTxId(null);
    }
  }

  if (!ef) {
    return (
      <View style={[styles.goalCard, { borderColor: "rgba(68,71,72,0.35)", backgroundColor: "#0e0e0e" }]}>
        <View style={styles.goalCardHeader}>
          <Text style={styles.efCleanTitle}>🛡️  Emergency Fund</Text>
          <Text style={styles.efCleanSubtitle}>Priority</Text>
        </View>
        <View style={styles.efAmountBlock}>
          <Skeleton width="60%" height={28} radius={6} />
          <Skeleton width="15%" height={16} radius={4} />
        </View>
        <Skeleton width="100%" height={6} radius={3} style={{ marginTop: 12, marginBottom: 12 }} />
        <View style={styles.efFooterRow}>
          <Text style={styles.efFooterText}>Loading details...</Text>
        </View>
      </View>
    );
  }

  const progressClamped = Math.min(100, Math.max(0, ef.progressPct || 0));
  const isComplete = ef.isComplete || progressClamped >= 100;
  const etaStr = ef.estimatedCompletionDate
    ? new Date(ef.estimatedCompletionDate).toLocaleDateString("en-US", { month: "short", year: "numeric" })
    : "N/A";
  const breakdown = ef.efBreakdown;

  return (
    <View
      style={[
        styles.goalCard,
        isComplete
          ? { borderColor: "rgba(16, 185, 129, 0.4)", backgroundColor: "rgba(6, 78, 59, 0.2)" }
          : { borderColor: "rgba(249, 115, 22, 0.4)", backgroundColor: "rgba(67, 20, 7, 0.2)" },
      ]}
    >
      <View style={styles.goalCardHeader}>
        <View>
          <Text style={styles.efCleanTitle}>{isComplete ? "✅" : "🛡️"}  Emergency Fund</Text>
          {!isComplete && (
            <View
              style={[
                styles.efWarningBadge,
                ef.goalsRatio && ef.goalsRatio > 0
                  ? { backgroundColor: "rgba(16, 185, 129, 0.15)", borderColor: "rgba(16, 185, 129, 0.4)" }
                  : null,
              ]}
            >
              <Text
                style={[
                  styles.efWarningBadgeText,
                  ef.goalsRatio && ef.goalsRatio > 0 ? { color: "#6ee7b7" } : null,
                ]}
              >
                {ef.goalsRatio && ef.goalsRatio > 0
                  ? `⚡ DUAL-TRACK (${Math.round((ef.efRatio ?? 0.7) * 100)}% EF / ${Math.round((ef.goalsRatio ?? 0.3) * 100)}% GOALS)`
                  : "🔒 STRICT MODE: 100% EF DRIP"}
              </Text>
            </View>
          )}
        </View>
        <Text style={[styles.efCleanSubtitle, isComplete ? { color: "#6ee7b7" } : { color: "#fdba74" }]}>
          {isComplete ? "Fully Funded" : `Tier ${ef.tier ?? 2}`}
        </Text>
      </View>

      <View style={styles.efAmountBlock}>
        <Text>
          <Text style={[styles.efAmountText, isComplete ? { color: "#6ee7b7" } : { color: "#ffffff" }]}>
            {formatCurrency(ef.savedAmount)}
          </Text>
          <Text style={styles.efAmountTextSub}> / {formatCurrency(ef.targetAmount)}</Text>
        </Text>
        <Text style={[styles.efAmountTextSub, isComplete ? { color: "#6ee7b7" } : { color: "#fdba74" }]}>
          {progressClamped.toFixed(0)}%
        </Text>
      </View>

      <View style={styles.efProgressBg}>
        <View
          style={[
            styles.efProgressFill,
            isComplete ? { backgroundColor: "#34d399" } : { backgroundColor: "#f97316" },
            { width: `${progressClamped}%` },
          ]}
        />
      </View>

      <View style={styles.efFooterRow}>
        <View style={styles.efFooterLeft}>
          {isComplete ? (
            <Text style={styles.efFooterText}>
              Norm. Burn: {formatCurrency(ef.avgMonthlyExpenses)}/mo
            </Text>
          ) : (
            <View style={{ gap: 2 }}>
              <Text style={styles.efFooterText}>
                Norm. Burn: {formatCurrency(ef.avgMonthlyExpenses)}/mo
              </Text>
              <Text style={styles.efFooterText}>
                EF Drip: {formatCurrency(ef.efMonthlyDrip ?? ef.monthlyCapacity)}/mo
              </Text>
              <Text style={styles.efFooterText}>
                Goals: {formatCurrency(ef.availableGoalCapacity ?? 0)}/mo
              </Text>
            </View>
          )}
        </View>
        <View style={styles.efFooterRight}>
          <Text style={[styles.efFooterEtaText, isComplete && { color: "#34d399" }]}>
            ETA: {isComplete ? "Achieved 🎉" : etaStr}
          </Text>
        </View>
      </View>

      {breakdown && (
        <View style={styles.breakdownContainer}>
          <Pressable
            onPress={() => setShowBreakdown((v) => !v)}
            style={styles.breakdownToggle}
          >
            <View style={styles.breakdownToggleLeft}>
              <Text style={styles.breakdownToggleText}>Target Breakdown</Text>
              <View style={styles.confidencePill}>
                <Text style={styles.confidencePillText}>
                  {breakdown.confidence.level} ({breakdown.confidence.score}%)
                </Text>
              </View>
              {breakdown.reviewCandidates.length > 0 && (
                <View style={styles.reviewPill}>
                  <Text style={styles.reviewPillText}>{breakdown.reviewCandidates.length} review</Text>
                </View>
              )}
            </View>
            <Text style={styles.breakdownChevron}>{showBreakdown ? "Hide ▲" : "Show ▼"}</Text>
          </Pressable>

          {showBreakdown && (
            <View style={styles.breakdownBody}>
              <View style={styles.breakdownSection}>
                <View style={styles.breakdownRow}>
                  <Text style={styles.breakdownHeading}>Recurring Commitments</Text>
                  <Text style={styles.breakdownAmount}>{formatCurrency(breakdown.recurringMonthlyCommitments)}/mo</Text>
                </View>
                {breakdown.recurringItems.map((item) => (
                  <View key={item.id} style={styles.breakdownRow}>
                    <Text style={styles.breakdownItemLabel} numberOfLines={1}>
                      {item.merchant} ({item.interval})
                    </Text>
                    <Text style={styles.breakdownItemValue}>{formatCurrency(Math.round(item.monthlyEquivalent))}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.breakdownSection}>
                <View style={styles.breakdownRow}>
                  <Text style={styles.breakdownHeading}>Normalized Variable</Text>
                  <Text style={styles.breakdownAmount}>{formatCurrency(breakdown.normalizedVariableMonthlyExpenses)}/mo</Text>
                </View>
                {breakdown.variableCategoryBreakdown.slice(0, 5).map((cat) => (
                  <View key={cat.category} style={styles.breakdownRow}>
                    <Text style={styles.breakdownItemLabel}>{cat.category}</Text>
                    <Text style={styles.breakdownItemValue}>{formatCurrency(cat.monthlyAverage)}</Text>
                  </View>
                ))}
                <View style={[styles.breakdownRow, { marginTop: 4 }]}>
                  <Text style={styles.breakdownMuted}>Essential-only reference</Text>
                  <Text style={styles.breakdownMuted}>{formatCurrency(breakdown.essentialMonthlyBurnRate)}/mo</Text>
                </View>
              </View>

              {breakdown.excludedSummary.length > 0 && (
                <View style={styles.breakdownSection}>
                  <View style={styles.breakdownRow}>
                    <Text style={styles.breakdownHeading}>Excluded (6M Window)</Text>
                    <Text style={[styles.breakdownAmount, { color: "#6ee7b7" }]}>{formatCurrency(breakdown.totalExcludedAmount)}</Text>
                  </View>
                  {breakdown.excludedSummary.map((ex) => (
                    <View key={ex.reason} style={styles.breakdownRow}>
                      <Text style={styles.breakdownItemLabel}>{ex.label} ({ex.count})</Text>
                      <Text style={styles.breakdownItemValue}>{formatCurrency(ex.totalAmount)}</Text>
                    </View>
                  ))}
                </View>
              )}

              {breakdown.reviewCandidates.length > 0 && (
                <View style={styles.reviewSection}>
                  <Text style={styles.reviewHeading}>Flagged for Optional Review</Text>
                  {breakdown.reviewCandidates.map((cand) => (
                    <View key={cand.txId} style={styles.reviewItem}>
                      <Text style={styles.reviewTitle}>
                        {cand.merchant} — {formatCurrency(cand.amount)}
                      </Text>
                      <Text style={styles.reviewReason}>{cand.reasonLabel}</Text>
                      <View style={styles.reviewActions}>
                        <Pressable
                          disabled={savingTxId === cand.txId}
                          onPress={() => void handleReviewAction(cand.txId, "EXCLUDE_ONE_TIME")}
                          style={styles.reviewBtnExclude}
                        >
                          <Text style={styles.reviewBtnExcludeText}>One-Time</Text>
                        </Pressable>
                        <Pressable
                          disabled={savingTxId === cand.txId}
                          onPress={() => void handleReviewAction(cand.txId, "EXCLUDE_DEPOSIT")}
                          style={styles.reviewBtnNeutral}
                        >
                          <Text style={styles.reviewBtnNeutralText}>Deposit</Text>
                        </Pressable>
                        <Pressable
                          disabled={savingTxId === cand.txId}
                          onPress={() => void handleReviewAction(cand.txId, "INCLUDE_VARIABLE")}
                          style={styles.reviewBtnKeep}
                        >
                          <Text style={styles.reviewBtnKeepText}>Keep</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  goalCard: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    gap: 16,
    overflow: "hidden",
    position: "relative",
  },
  goalCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  efCleanTitle: {
    color: "#ffffff",
    fontFamily: "Hanken Grotesk",
    fontSize: 18,
    fontWeight: "600",
  },
  efCleanSubtitle: {
    color: "#8e9192",
    fontFamily: "JetBrains Mono",
    fontSize: 11,
    letterSpacing: 0.5,
  },
  efAmountBlock: {
    marginTop: -4,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
  },
  efAmountText: {
    color: "#ffffff",
    fontFamily: "JetBrains Mono",
    fontSize: 28,
    fontWeight: "700",
  },
  efAmountTextSub: {
    color: "#8e9192",
    fontFamily: "JetBrains Mono",
    fontSize: 16,
    fontWeight: "600",
  },
  efProgressBg: {
    height: 6,
    borderRadius: 3,
    backgroundColor: "rgba(0,0,0,0.4)",
    overflow: "hidden",
    marginTop: 4,
    marginBottom: 4,
  },
  efProgressFill: {
    height: "100%",
    borderRadius: 3,
  },
  efFooterRow: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  efFooterLeft: {
    flex: 1,
    paddingRight: 8,
  },
  efFooterRight: {
    flexShrink: 0,
    alignItems: "flex-end",
  },
  efFooterText: {
    color: "#8e9192",
    fontFamily: "Inter",
    fontSize: 12,
    lineHeight: 17,
  },
  efFooterEtaText: {
    color: "#fbbf24",
    fontFamily: "JetBrains Mono",
    fontSize: 12,
    fontWeight: "700",
  },
  efWarningBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(249, 115, 22, 0.15)",
    marginTop: 6,
  },
  efWarningBadgeText: {
    color: "#fdba74",
    fontFamily: "JetBrains Mono",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  breakdownContainer: {
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    paddingTop: 12,
    gap: 10,
  },
  breakdownToggle: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  breakdownToggleLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  breakdownToggleText: {
    color: "#e2e8f0",
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "600",
  },
  confidencePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.15)",
  },
  confidencePillText: {
    color: "#6ee7b7",
    fontFamily: "JetBrains Mono",
    fontSize: 10,
    fontWeight: "700",
  },
  reviewPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(249, 115, 22, 0.2)",
  },
  reviewPillText: {
    color: "#fdba74",
    fontFamily: "JetBrains Mono",
    fontSize: 10,
    fontWeight: "700",
  },
  breakdownChevron: {
    color: "#94a3b8",
    fontFamily: "JetBrains Mono",
    fontSize: 11,
  },
  breakdownBody: {
    gap: 12,
    backgroundColor: "rgba(0,0,0,0.3)",
    borderRadius: 12,
    padding: 12,
  },
  breakdownSection: {
    gap: 4,
  },
  breakdownRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  breakdownHeading: {
    color: "#f8fafc",
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "700",
  },
  breakdownAmount: {
    color: "#ffffff",
    fontFamily: "JetBrains Mono",
    fontSize: 12,
    fontWeight: "700",
  },
  breakdownItemLabel: {
    flex: 1,
    color: "#94a3b8",
    fontFamily: "Inter",
    fontSize: 11,
  },
  breakdownItemValue: {
    color: "#cbd5e1",
    fontFamily: "JetBrains Mono",
    fontSize: 11,
  },
  breakdownMuted: {
    color: "#64748b",
    fontFamily: "Inter",
    fontSize: 11,
  },
  reviewSection: {
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
    paddingTop: 10,
    gap: 8,
  },
  reviewHeading: {
    color: "#fdba74",
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "700",
  },
  reviewItem: {
    gap: 4,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.05)",
  },
  reviewTitle: {
    color: "#e2e8f0",
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "600",
  },
  reviewReason: {
    color: "#94a3b8",
    fontFamily: "Inter",
    fontSize: 11,
  },
  reviewActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  reviewBtnExclude: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "rgba(249, 115, 22, 0.2)",
  },
  reviewBtnExcludeText: {
    color: "#fdba74",
    fontSize: 11,
    fontWeight: "600",
  },
  reviewBtnNeutral: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "rgba(255, 255, 255, 0.1)",
  },
  reviewBtnNeutralText: {
    color: "#e2e8f0",
    fontSize: 11,
    fontWeight: "600",
  },
  reviewBtnKeep: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "rgba(16, 185, 129, 0.18)",
  },
  reviewBtnKeepText: {
    color: "#6ee7b7",
    fontSize: 11,
    fontWeight: "600",
  },
});

import React, { useCallback, useEffect, useRef, useState } from "react";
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
import { clearClientCache } from "../../lib/clientCache";
import {
  formatCurrencyAmount,
  formatIndianAmountInput,
  parseIndianAmountInput,
  useCurrency,
} from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import type { Goal } from "../../types/goal";
import { DatePickerModal, fullDateLabel, toDateKey } from "../DatePickerModal";
import { ConfirmModal } from "../ConfirmModal";
import {
  BottomSheet,
  EmptyStateCard,
  SparkIcon,
  TonalCard,
  TonalSub,
  formatCompactINR,
  progressColor,
  useToast,
} from "../ui/NorthPrimitives";
import { CardLinesSkeleton, GoalsSkeleton } from "../ui/NorthSkeletons";

function parseCompactAmountLabel(raw?: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[,₹$\s/a-zA-Z]/g, "");
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  if (/cr/i.test(raw)) return num * 10000000;
  if (/l/i.test(raw)) return num * 100000;
  if (/k/i.test(raw)) return num * 1000;
  return num;
}

export type GoalConflict = {
  type: string;
  severity: "low" | "medium" | "high";
  message: string;
  tradeoffs?: string[];
};

type AiRec = { text: string; rationale?: string; priority?: string };

function getEtaLabel(goal: Goal): string {
  if (!goal.eta) return "—";
  if (typeof goal.eta === "string") return goal.eta;
  if (typeof goal.eta.months === "number" && goal.eta.months >= 0) {
    return `${goal.eta.months} mo`;
  }
  if (goal.eta.eta) {
    return new Date(goal.eta.eta).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  }
  return "—";
}

export function GoalsTab({
  goals,
  completedGoals,
  conflicts,
  monthlyCapacityLabel,
  totalRecommendedLabel,
  addTrigger,
  loading,
  refreshing,
  onRefresh,
  onUpdated,
}: {
  goals: Goal[];
  completedGoals: Goal[];
  conflicts: GoalConflict[];
  monthlyCapacityLabel?: string;
  totalRecommendedLabel?: string;
  addTrigger: number;
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onUpdated: () => void;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [statusFilter, setStatusFilter] = useState<"ACTIVE" | "COMPLETED">("ACTIVE");
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
  const [conflictsOpen, setConflictsOpen] = useState(false);

  // Create/Edit Goal sheet
  const [formOpen, setFormOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [title, setTitle] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [priority, setPriority] = useState(3);
  const [initialAllocation, setInitialAllocation] = useState("");
  const [notes, setNotes] = useState("");
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Complete goal sheet
  const [completeTarget, setCompleteTarget] = useState<Goal | null>(null);
  const [completeNotes, setCompleteNotes] = useState("");
  const [completing, setCompleting] = useState(false);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<Goal | null>(null);
  const [deleting, setDeleting] = useState(false);

  // AI Commentary sheet
  const [aiOpen, setAiOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiData, setAiData] = useState<{ recommendations?: AiRec[]; rationale?: string } | null>(null);

  const openCreate = useCallback(() => {
    setEditingGoal(null);
    setTitle("");
    setTargetAmount("");
    setTargetDate("");
    setPriority(3);
    setInitialAllocation("");
    setNotes("");
    setFormOpen(true);
  }, []);

  const lastAddRef = useRef(addTrigger);
  useEffect(() => {
    if (addTrigger > lastAddRef.current) {
      lastAddRef.current = addTrigger;
      openCreate();
    }
  }, [addTrigger, openCreate]);

  const openEdit = (g: Goal) => {
    setSelectedGoal(null);
    setEditingGoal(g);
    setTitle(g.title);
    setTargetAmount(formatIndianAmountInput(String(g.targetAmount)));
    setTargetDate(g.targetDate ? toDateKey(new Date(g.targetDate)) : "");
    setPriority(g.priority || 3);
    setInitialAllocation("");
    setNotes(g.notes || "");
    setFormOpen(true);
  };

  const handleSave = async () => {
    const targetNum = Number(parseIndianAmountInput(targetAmount));
    if (!title.trim() || !Number.isFinite(targetNum) || targetNum <= 0) {
      showError("Invalid Goal", "Enter a title and a positive target amount.");
      return;
    }
    setSaving(true);
    try {
      if (editingGoal) {
        const res = await fetch(apiUrl(`/api/goals/${editingGoal.id}`), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            targetAmount: targetNum,
            targetDate: targetDate || null,
            priority,
            notes: notes.trim() || null,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Failed to update goal");
        showToast("Goal updated", "success");
      } else {
        const initAlloc = initialAllocation.trim()
          ? Number(parseIndianAmountInput(initialAllocation))
          : 0;
        const res = await fetch(apiUrl("/api/goals"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            targetAmount: targetNum,
            targetDate: targetDate || undefined,
            priority,
            notes: notes.trim() || undefined,
            initialAllocation: Number.isFinite(initAlloc) ? initAlloc : 0,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Failed to create goal");
        showToast("Goal created", "success");
      }
      clearClientCache();
      setFormOpen(false);
      onUpdated();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async () => {
    if (!completeTarget) return;
    setCompleting(true);
    try {
      const res = await fetch(apiUrl(`/api/goals/${completeTarget.id}`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "COMPLETED",
          ...(completeNotes.trim() ? { notes: completeNotes.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to complete goal");
      clearClientCache();
      setCompleteTarget(null);
      setCompleteNotes("");
      setSelectedGoal(null);
      showToast("Goal marked completed", "success");
      onUpdated();
    } catch (e) {
      showError("Update Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setCompleting(false);
    }
  };

  const handleReopen = async (g: Goal) => {
    try {
      const res = await fetch(apiUrl(`/api/goals/${g.id}`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      if (!res.ok) throw new Error("Failed to reopen goal");
      clearClientCache();
      setSelectedGoal(null);
      showToast(`Reopened ${g.title}`, "success");
      onUpdated();
    } catch (e) {
      showError("Update Failed", e instanceof Error ? e.message : String(e));
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(apiUrl(`/api/goals/${deleteTarget.id}`), { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete goal");
      clearClientCache();
      setDeleteTarget(null);
      setSelectedGoal(null);
      showToast("Goal deleted");
      onUpdated();
    } catch (e) {
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const loadAiCommentary = async (force = false) => {
    setAiOpen(true);
    setAiLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/goals/ai${force ? "?force=true" : ""}`));
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || "Failed to load commentary");
      setAiData(data);
    } catch (e) {
      showError("AI Commentary", e instanceof Error ? e.message : String(e));
    } finally {
      setAiLoading(false);
    }
  };

  const list = statusFilter === "ACTIVE" ? goals : completedGoals;

  if (loading && goals.length === 0 && completedGoals.length === 0) {
    return <GoalsSkeleton />;
  }

  return (
    <>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
      >
        <View style={styles.toolbar}>
          <View style={styles.filterGroup}>
            {(["ACTIVE", "COMPLETED"] as const).map((st) => {
              const active = statusFilter === st;
              return (
                <Pressable
                  key={st}
                  onPress={() => setStatusFilter(st)}
                  style={[
                    styles.filterPill,
                    { backgroundColor: active ? colors.accentContainer : colors.bgSurface },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterPillText,
                      { color: active ? colors.accentContainerText : colors.textSecondary },
                    ]}
                  >
                    {st === "ACTIVE" ? `Active (${goals.length})` : `Completed (${completedGoals.length})`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            onPress={() => void loadAiCommentary(false)}
            style={[styles.commentaryBtn, { backgroundColor: colors.bgSurface }]}
          >
            <SparkIcon size={14} />
            <Text style={[styles.commentaryText, { color: colors.textPrimary }]}>Commentary</Text>
          </Pressable>
        </View>

        {statusFilter === "ACTIVE" && conflicts.length > 0 ? (() => {
          const hasHigh = conflicts.some((c) => c.severity === "high");
          const tone = hasHigh ? colors.neg : colors.warn;
          const toneSoft = hasHigh ? colors.negSoft : colors.warnSoft;
          const capVal = parseCompactAmountLabel(monthlyCapacityLabel);
          const needVal = parseCompactAmountLabel(totalRecommendedLabel);
          const maxBar = Math.max(1, capVal, needVal);
          return (
            <TonalCard style={styles.conflictCard}>
              <Pressable
                onPress={() => setConflictsOpen((v) => !v)}
                style={styles.conflictHead}
              >
                <View style={[styles.conflictIconWrap, { backgroundColor: toneSoft }]}>
                  <Feather name="alert-triangle" size={14} color={tone} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.conflictTitleRow}>
                    <Text style={[styles.conflictTitle, { color: colors.textPrimary }]}>
                      {conflicts.length} Funding Gap{conflicts.length === 1 ? "" : "s"}
                    </Text>
                    <View style={[styles.sevBadge, { backgroundColor: toneSoft }]}>
                      <Text style={[styles.sevText, { color: tone }]}>
                        {hasHigh ? "HIGH" : "WARN"}
                      </Text>
                    </View>
                  </View>
                  {monthlyCapacityLabel && totalRecommendedLabel ? (
                    <Text style={[styles.conflictMeta, { color: colors.textMuted }]} numberOfLines={1}>
                      {monthlyCapacityLabel}/mo capacity vs {totalRecommendedLabel}/mo needed
                    </Text>
                  ) : (
                    <Text style={[styles.conflictMeta, { color: colors.textMuted }]} numberOfLines={1}>
                      Tap to review tradeoffs
                    </Text>
                  )}
                </View>
                <Feather
                  name={conflictsOpen ? "chevron-up" : "chevron-down"}
                  size={16}
                  color={colors.textMuted}
                />
              </Pressable>

              {capVal > 0 && needVal > 0 ? (
                <View style={styles.conflictBars}>
                  <View style={styles.barRow}>
                    <Text style={[styles.barLabel, { color: colors.textMuted }]}>Capacity</Text>
                    <View style={[styles.barTrack, { backgroundColor: colors.bgElevated }]}>
                      <View style={[styles.barFill, { width: `${Math.min(100, (capVal / maxBar) * 100)}%`, backgroundColor: colors.pos }]} />
                    </View>
                    <Text style={[styles.barVal, { color: colors.textPrimary }]}>{monthlyCapacityLabel}</Text>
                  </View>
                  <View style={styles.barRow}>
                    <Text style={[styles.barLabel, { color: colors.textMuted }]}>Needed</Text>
                    <View style={[styles.barTrack, { backgroundColor: colors.bgElevated }]}>
                      <View style={[styles.barFill, { width: `${Math.min(100, (needVal / maxBar) * 100)}%`, backgroundColor: tone }]} />
                    </View>
                    <Text style={[styles.barVal, { color: tone }]}>{totalRecommendedLabel}</Text>
                  </View>
                </View>
              ) : null}

              {conflictsOpen ? (
                <View style={[styles.conflictList, { borderTopColor: colors.divider }]}>
                  {conflicts.map((c, idx) => (
                    <View key={`${c.type}-${idx}`} style={{ gap: 4 }}>
                      <Text style={[styles.conflictItemMsg, { color: colors.textSecondary }]}>
                        {c.message}
                      </Text>
                      {(c.tradeoffs ?? []).slice(0, 3).map((tr, ti) => (
                        <Text key={ti} style={[styles.tradeoffText, { color: colors.textMuted }]}>
                          • {tr}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              ) : null}
            </TonalCard>
          );
        })() : null}

        {list.length === 0 ? (
          <EmptyStateCard
            icon="target"
            message={
              statusFilter === "ACTIVE" ? "No active goals yet." : "No completed goals yet."
            }
            actionLabel={statusFilter === "ACTIVE" ? "Create Goal" : undefined}
            onAction={statusFilter === "ACTIVE" ? openCreate : undefined}
          />
        ) : (
          <View style={{ gap: 12 }}>
            {list.map((g) => {
              const isCompleted = statusFilter === "COMPLETED";
              const spent = Math.max(0, Number(g.spentAmount || 0));
              const resultantTarget = Math.max(0, g.resultantTargetAmount ?? g.targetAmount - spent);
              const pct =
                typeof g.progressPct === "number"
                  ? Math.round(g.progressPct)
                  : resultantTarget <= 0
                    ? 100
                    : Math.min(100, Math.round((g.currentAmount / resultantTarget) * 100));
              const variance = g.targetAmount - spent;
              const monthly =
                typeof g.recommendedMonthlyContribution === "number"
                  ? g.recommendedMonthlyContribution
                  : typeof g.recommendedMonthly === "number"
                    ? g.recommendedMonthly
                    : null;

              return (
                <TonalCard key={g.id} style={styles.goalCard}>
                  <View style={styles.goalHead}>
                    <Pressable onPress={() => setSelectedGoal(g)} style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.goalTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                        {g.title}
                      </Text>
                      <Text style={[styles.goalSub, { color: colors.textMuted }]}>
                        {isCompleted
                          ? `Completed${g.completedAt ? ` · ${new Date(g.completedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}`
                          : `P${g.priority} · ETA ${getEtaLabel(g)}`}
                      </Text>
                    </Pressable>
                    <View style={styles.goalActions}>
                      <Pressable
                        accessibilityLabel="View tagged transactions"
                        onPress={() =>
                          router.push({
                            pathname: "/transactions",
                            params: { sub: "ledger", goalId: g.id, dateRange: "all" },
                          })
                        }
                        style={[styles.iconBtn, { backgroundColor: colors.bgElevated }]}
                      >
                        <Feather name="file-text" size={14} color={colors.accent} />
                      </Pressable>
                      {isCompleted ? (
                        <Pressable
                          onPress={() => void handleReopen(g)}
                          style={[styles.reopenBtn, { backgroundColor: colors.bgElevated }]}
                        >
                          <Text style={[styles.reopenText, { color: colors.textPrimary }]}>Reopen</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>

                  {isCompleted ? (
                    <View style={[styles.compGrid, { borderTopColor: colors.divider }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.smallMuted, { color: colors.textMuted }]}>Target</Text>
                        <Text style={[styles.compVal, { color: colors.textPrimary }]}>
                          {formatCompactINR(g.targetAmount, currencyCode)}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.smallMuted, { color: colors.textMuted }]}>Actual spend</Text>
                        <Text style={[styles.compVal, { color: colors.textPrimary }]}>
                          {formatCompactINR(spent, currencyCode)}
                        </Text>
                      </View>
                      <View style={{ flex: 1, alignItems: "flex-end" }}>
                        <Text style={[styles.smallMuted, { color: colors.textMuted }]}>Budget</Text>
                        <Text
                          style={[
                            styles.compVal,
                            { color: variance >= 0 ? colors.pos : colors.neg },
                          ]}
                        >
                          {formatCompactINR(Math.abs(variance), currencyCode)}{" "}
                          {variance >= 0 ? "under" : "over"}
                        </Text>
                      </View>
                    </View>
                  ) : (
                    <Pressable onPress={() => setSelectedGoal(g)} style={{ gap: 8 }}>
                      <View style={styles.progTop}>
                        <Text style={[styles.progNums, { color: colors.textPrimary }]}>
                          {formatCurrencyAmount(g.currentAmount, currencyCode)}{" "}
                          <Text style={{ color: colors.textMuted }}>
                            / {formatCompactINR(resultantTarget || g.targetAmount, currencyCode)}
                          </Text>
                        </Text>
                        <Text style={[styles.progPct, { color: progressColor(pct, colors) }]}>{pct}%</Text>
                      </View>
                      <View style={[styles.track, { backgroundColor: colors.bgElevated }]}>
                        <View
                          style={[
                            styles.fill,
                            { width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: progressColor(pct, colors) },
                          ]}
                        />
                      </View>
                      <View style={[styles.goalFoot, { borderTopColor: colors.divider }]}>
                        <Text style={[styles.goalFootText, { color: colors.textMuted }]}>
                          Spent on goal:{" "}
                          <Text style={{ color: colors.textPrimary, fontWeight: "600" }}>
                            {formatCurrencyAmount(spent, currencyCode)}
                          </Text>
                        </Text>
                        <Text style={[styles.goalFootText, { color: colors.textMuted }]}>
                          {monthly !== null ? `${formatCompactINR(monthly, currencyCode)}/mo` : "—"}
                        </Text>
                      </View>
                    </Pressable>
                  )}
                </TonalCard>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Goal Detail Sheet */}
      <BottomSheet
        visible={Boolean(selectedGoal)}
        title={selectedGoal?.title || "Goal"}
        subtitle={
          selectedGoal?.status === "COMPLETED"
            ? "Completed goal"
            : `Priority ${selectedGoal?.priority ?? 3} · Health: ${selectedGoal?.health || "—"}`
        }
        onClose={() => setSelectedGoal(null)}
      >
        {selectedGoal ? (
          <View style={styles.formGap}>
            <TonalSub style={styles.detailSummary}>
              <View style={styles.detailRow}>
                <Text style={[styles.detailKey, { color: colors.textMuted }]}>Original target</Text>
                <Text style={[styles.detailVal, { color: colors.textPrimary }]}>
                  {formatCurrencyAmount(selectedGoal.targetAmount, currencyCode)}
                </Text>
              </View>
              {selectedGoal.status !== "COMPLETED" ? (
                <View style={styles.detailRow}>
                  <Text style={[styles.detailKey, { color: colors.textMuted }]}>Saved</Text>
                  <Text style={[styles.detailVal, { color: colors.accent }]}>
                    {formatCurrencyAmount(selectedGoal.currentAmount, currencyCode)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.detailRow}>
                <Text style={[styles.detailKey, { color: colors.textMuted }]}>
                  {selectedGoal.status === "COMPLETED" ? "Actual spend" : "Spent on goal"}
                </Text>
                <Text style={[styles.detailVal, { color: colors.textPrimary }]}>
                  {formatCurrencyAmount(selectedGoal.spentAmount || 0, currencyCode)}
                </Text>
              </View>
              {selectedGoal.status !== "COMPLETED" ? (
                <>
                  <View style={styles.detailRow}>
                    <Text style={[styles.detailKey, { color: colors.textMuted }]}>Recommended / mo</Text>
                    <Text style={[styles.detailVal, { color: colors.textPrimary }]}>
                      {formatCurrencyAmount(
                        selectedGoal.recommendedMonthlyContribution ?? selectedGoal.recommendedMonthly ?? 0,
                        currencyCode,
                      )}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={[styles.detailKey, { color: colors.textMuted }]}>Target date</Text>
                    <Text style={[styles.detailVal, { color: colors.textPrimary }]}>
                      {selectedGoal.targetDate ? fullDateLabel(toDateKey(new Date(selectedGoal.targetDate))) : "—"}
                    </Text>
                  </View>
                  {typeof selectedGoal.confidenceScore === "number" ? (
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailKey, { color: colors.textMuted }]}>Confidence</Text>
                      <Text style={[styles.detailVal, { color: colors.pos }]}>
                        {selectedGoal.confidenceScore}%
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : null}
              {selectedGoal.notes ? (
                <Text style={[styles.notesPreview, { color: colors.textSecondary, borderTopColor: colors.divider }]}>
                  {selectedGoal.notes}
                </Text>
              ) : null}
            </TonalSub>

            {/* Milestones */}
            {selectedGoal.milestones && selectedGoal.milestones.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Milestones</Text>
                <TonalSub style={styles.milestonesBox}>
                  {selectedGoal.milestones.map((m, idx) => (
                    <View key={`${m.label}-${idx}`} style={styles.milestoneRow}>
                      <View style={styles.msRail}>
                        <View
                          style={[
                            styles.msDot,
                            m.achieved
                              ? { backgroundColor: colors.posSoft, borderColor: colors.pos }
                              : { borderColor: colors.textMuted },
                          ]}
                        >
                          {m.achieved ? <Feather name="check" size={10} color={colors.pos} /> : null}
                        </View>
                        {idx < (selectedGoal.milestones?.length ?? 0) - 1 ? (
                          <View style={[styles.msLine, { backgroundColor: colors.dividerStrong }]} />
                        ) : null}
                      </View>
                      <View style={styles.msCopy}>
                        <Text style={[styles.msLabel, { color: m.achieved ? colors.textPrimary : colors.textSecondary }]}>
                          {m.label}
                        </Text>
                        <Text style={[styles.msSub, { color: colors.textMuted }]}>{m.amountLabel}</Text>
                      </View>
                    </View>
                  ))}
                </TonalSub>
              </View>
            ) : null}

            <Pressable
              onPress={() => {
                const gid = selectedGoal.id;
                setSelectedGoal(null);
                router.push({
                  pathname: "/transactions",
                  params: { sub: "ledger", goalId: gid, dateRange: "all" },
                });
              }}
              style={[styles.secondaryBtn, { backgroundColor: colors.bgElevated }]}
            >
              <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                View Tagged Transactions →
              </Text>
            </Pressable>

            <View style={styles.twoCol}>
              <Pressable
                onPress={() => openEdit(selectedGoal)}
                style={[styles.secondaryBtn, { backgroundColor: colors.bgElevated, flex: 1 }]}
              >
                <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                  Edit
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  if (selectedGoal.status === "COMPLETED") {
                    void handleReopen(selectedGoal);
                  } else {
                    setCompleteTarget(selectedGoal);
                    setCompleteNotes(selectedGoal.notes || "");
                  }
                }}
                style={[styles.primaryBtn, { backgroundColor: colors.ctaBg, flex: 1.4 }]}
              >
                <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>
                  {selectedGoal.status === "COMPLETED" ? "Reopen" : "Mark Completed"}
                </Text>
              </Pressable>
            </View>

            <Pressable
              onPress={() => setDeleteTarget(selectedGoal)}
              style={[styles.secondaryBtn, { backgroundColor: colors.negSoft }]}
            >
              <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                Delete Goal
              </Text>
            </Pressable>
          </View>
        ) : null}
      </BottomSheet>

      {/* Add / Edit Goal Sheet — Complete Fields */}
      <BottomSheet
        visible={formOpen}
        title={editingGoal ? "Edit Goal" : "New Financial Goal"}
        subtitle="Prioritizes automatically after Emergency Fund"
        onClose={() => setFormOpen(false)}
      >
        <View style={styles.formGap}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Goal title (e.g. Home Down Payment)"
            placeholderTextColor={colors.textMuted}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />

          <View style={styles.twoCol}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Target ({currencySymbol}) *</Text>
              <TextInput
                value={targetAmount}
                onChangeText={(t) => setTargetAmount(formatIndianAmountInput(t))}
                placeholder="e.g. 5,00,000"
                placeholderTextColor={colors.textMuted}
                keyboardType="numeric"
                style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Target Date</Text>
              <Pressable
                onPress={() => setDatePickerOpen(true)}
                style={[styles.textInput, { backgroundColor: colors.bgElevated, justifyContent: "center" }]}
              >
                <Text style={{ color: targetDate ? colors.textPrimary : colors.textMuted, fontFamily: "Inter", fontSize: 13 }}>
                  {targetDate ? fullDateLabel(targetDate) : "Optional"}
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Priority (1 = highest)</Text>
            <View style={styles.priorityRow}>
              {[1, 2, 3, 4, 5].map((p) => {
                const active = priority === p;
                return (
                  <Pressable
                    key={p}
                    onPress={() => setPriority(p)}
                    style={[
                      styles.priorityPill,
                      { backgroundColor: active ? colors.accentContainer : colors.bgElevated },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? colors.accentContainerText : colors.textSecondary,
                        fontFamily: "Inter",
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      P{p}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {!editingGoal ? (
            <View style={{ gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                Initial Allocation ({currencySymbol}, optional)
              </Text>
              <TextInput
                value={initialAllocation}
                onChangeText={(t) => setInitialAllocation(formatIndianAmountInput(t))}
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                keyboardType="numeric"
                style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Notes</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Optional notes"
              placeholderTextColor={colors.textMuted}
              multiline
              style={[styles.textInput, { height: 72, paddingTop: 12, textAlignVertical: "top", backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>

          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>
                {editingGoal ? "Save Changes" : "Create Goal"}
              </Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>

      {/* Complete Goal Sheet */}
      <BottomSheet
        visible={Boolean(completeTarget)}
        title={`Complete "${completeTarget?.title || "Goal"}"`}
        subtitle="Add optional completion notes before archiving"
        onClose={() => setCompleteTarget(null)}
      >
        <View style={styles.formGap}>
          <TextInput
            value={completeNotes}
            onChangeText={setCompleteNotes}
            placeholder="Completion notes (optional)"
            placeholderTextColor={colors.textMuted}
            multiline
            style={[styles.textInput, { height: 84, paddingTop: 12, textAlignVertical: "top", backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <Pressable
            disabled={completing}
            onPress={() => void handleComplete()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {completing ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>Confirm Completion</Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>

      {/* AI Goal Commentary Sheet */}
      <BottomSheet
        visible={aiOpen}
        title="AI Goal Commentary"
        subtitle="Priority & surplus feasibility analysis"
        onClose={() => setAiOpen(false)}
      >
        <View style={styles.formGap}>
          <Pressable
            disabled={aiLoading}
            onPress={() => void loadAiCommentary(true)}
            style={[styles.secondaryBtn, { backgroundColor: colors.bgElevated, alignSelf: "flex-end", paddingHorizontal: 14, height: 34 }]}
          >
            <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 11, fontWeight: "600" }}>
              Refresh
            </Text>
          </Pressable>
          {aiLoading ? (
            <CardLinesSkeleton lines={5} />
          ) : (
            <>
              {aiData?.rationale ? (
                <TonalSub style={{ padding: 14 }}>
                  <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 13, lineHeight: 19 }}>
                    {aiData.rationale}
                  </Text>
                </TonalSub>
              ) : null}
              {(aiData?.recommendations ?? []).map((rec, i) => (
                <TonalSub key={i} style={{ padding: 14, gap: 4 }}>
                  <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                    {rec.text}
                  </Text>
                  {rec.rationale ? (
                    <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 12, lineHeight: 17 }}>
                      {rec.rationale}
                    </Text>
                  ) : null}
                </TonalSub>
              ))}
              {!aiData?.rationale && !(aiData?.recommendations ?? []).length ? (
                <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12, textAlign: "center", paddingVertical: 16 }}>
                  No commentary returned yet. Tap Refresh to generate.
                </Text>
              ) : null}
            </>
          )}
        </View>
      </BottomSheet>

      <DatePickerModal
        visible={datePickerOpen}
        initialDate={targetDate || toDateKey(new Date())}
        onClose={() => setDatePickerOpen(false)}
        onSelect={(key) => {
          setTargetDate(key);
          setDatePickerOpen(false);
        }}
      />

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Delete Goal"
        description={`Delete "${deleteTarget?.title}"? Tagged transactions remain unaffected.`}
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  content: { paddingBottom: 120, gap: 14 },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  filterGroup: { flexDirection: "row", gap: 6, flexShrink: 1 },
  filterPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  filterPillText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  commentaryBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  commentaryText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  conflictCard: { padding: 14, borderRadius: 20, gap: 10 },
  conflictHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  conflictIconWrap: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  conflictTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  conflictTitle: { fontFamily: "Hanken Grotesk", fontSize: 13, fontWeight: "700" },
  sevBadge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  sevText: { fontFamily: "Inter", fontSize: 9, fontWeight: "700", letterSpacing: 0.4 },
  conflictMeta: { fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"], marginTop: 1 },
  conflictBars: { gap: 6 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  barLabel: { fontFamily: "Inter", fontSize: 10, width: 48 },
  barTrack: { flex: 1, height: 6, borderRadius: 3, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 3 },
  barVal: { fontFamily: "Inter", fontSize: 10, fontWeight: "600", width: 64, textAlign: "right", fontVariant: ["tabular-nums"] },
  conflictList: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 8 },
  conflictItemMsg: { fontFamily: "Inter", fontSize: 12, lineHeight: 17 },
  tradeoffText: { fontFamily: "Inter", fontSize: 11, lineHeight: 16, paddingLeft: 4 },
  goalCard: { padding: 16, gap: 12 },
  goalHead: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  goalTitle: { fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" },
  goalSub: { fontFamily: "Inter", fontSize: 11, marginTop: 2 },
  goalActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  reopenBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  reopenText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  progTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  progNums: { fontFamily: "Inter", fontSize: 12, fontWeight: "500", fontVariant: ["tabular-nums"] },
  progPct: { fontFamily: "Inter", fontSize: 12, fontWeight: "700", fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 3 },
  goalFoot: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, flexDirection: "row", justifyContent: "space-between" },
  goalFootText: { fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"] },
  compGrid: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, flexDirection: "row", gap: 8 },
  smallMuted: { fontFamily: "Inter", fontSize: 10 },
  compVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", marginTop: 2, fontVariant: ["tabular-nums"] },
  formGap: { gap: 12 },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  textInput: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 13 },
  twoCol: { flexDirection: "row", gap: 10 },
  priorityRow: { flexDirection: "row", gap: 8 },
  priorityPill: { flex: 1, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  primaryBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  secondaryBtn: { height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  detailSummary: { padding: 14, gap: 8 },
  detailRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  detailKey: { fontFamily: "Inter", fontSize: 12 },
  detailVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  notesPreview: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, fontFamily: "Inter", fontSize: 12, lineHeight: 17 },
  milestonesBox: { padding: 14, gap: 8 },
  milestoneRow: { flexDirection: "row", gap: 10 },
  msRail: { alignItems: "center", paddingTop: 2 },
  msDot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  msLine: { width: 1.5, flex: 1, minHeight: 14, marginTop: 2 },
  msCopy: { flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: 8 },
  msLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  msSub: { fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"] },
});

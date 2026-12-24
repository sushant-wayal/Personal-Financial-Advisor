import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { ConfirmModal } from "../ConfirmModal";
import {
  BottomSheet,
  DropdownSelect,
  EmptyStateCard,
  NorthSwitch,
  TonalCard,
  formatCompactINR,
  useToast,
} from "../ui/NorthPrimitives";
import { BudgetsSkeleton } from "../ui/NorthSkeletons";

type Category = { id: string; name: string };
type Budget = {
  id: string;
  categoryId: string;
  monthlyLimit: number;
  rollover: boolean;
  spent: number;
  available: number;
  totalLimit: number;
  category: Category;
};

export function BudgetsTab({
  addTrigger,
  onJumpToTransactions,
}: {
  addTrigger: number;
  onJumpToTransactions: (categoryName: string) => void;
}) {
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Budget | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [limitInput, setLimitInput] = useState("");
  const [rollover, setRollover] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Budget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(apiUrl("/api/budgets"));
      const data = await res.json();
      if (res.ok && data.ok) {
        setBudgets(data.budgets || []);
        setCategories(data.categories || []);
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

  const openAdd = useCallback(() => {
    setEditing(null);
    const usedIds = new Set(budgets.map((b) => b.categoryId));
    const firstAvailable = categories.find((c) => !usedIds.has(c.id)) ?? categories[0];
    setSelectedCategoryId(firstAvailable?.id || "");
    setLimitInput("");
    setRollover(false);
    setSheetOpen(true);
  }, [budgets, categories]);

  const lastAddRef = useRef(addTrigger);
  useEffect(() => {
    if (addTrigger > lastAddRef.current) {
      lastAddRef.current = addTrigger;
      openAdd();
    }
  }, [addTrigger, openAdd]);

  const openEdit = (b: Budget) => {
    setEditing(b);
    setSelectedCategoryId(b.categoryId);
    setLimitInput(formatIndianAmountInput(String(b.monthlyLimit)));
    setRollover(Boolean(b.rollover));
    setSheetOpen(true);
  };

  const handleSave = async () => {
    const limitNum = Number(parseIndianAmountInput(limitInput));
    if (!selectedCategoryId || !Number.isFinite(limitNum) || limitNum <= 0) {
      showError("Invalid Budget", "Select a category and enter a positive monthly limit.");
      return;
    }
    setSaving(true);
    try {
      const url = editing ? `/api/budgets/${editing.id}` : "/api/budgets";
      const method = editing ? "PATCH" : "POST";
      const res = await fetch(apiUrl(url), {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId: selectedCategoryId, monthlyLimit: limitNum, rollover }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) throw new Error(data?.error || "Failed to save budget");
      clearClientCache();
      setSheetOpen(false);
      showToast(editing ? "Budget updated" : "Budget created", "success");
      void load();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(apiUrl(`/api/budgets/${deleteTarget.id}`), { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) throw new Error(data?.error || "Failed to delete budget");
      clearClientCache();
      setDeleteTarget(null);
      setSheetOpen(false);
      showToast("Budget deleted");
      void load();
    } catch (e) {
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const totalSpent = useMemo(() => budgets.reduce((s, b) => s + Number(b.spent || 0), 0), [budgets]);
  const totalLimit = useMemo(
    () => budgets.reduce((s, b) => s + Number(b.totalLimit || b.monthlyLimit || 0), 0),
    [budgets],
  );

  const availableCategories = useMemo(() => {
    if (editing) return categories;
    const usedIds = new Set(budgets.map((b) => b.categoryId));
    return categories.filter((c) => !usedIds.has(c.id));
  }, [budgets, categories, editing]);

  const categoryDropdownOptions = useMemo(
    () => availableCategories.map((c) => ({ value: c.id, label: c.name })),
    [availableCategories],
  );

  if (loading && budgets.length === 0) {
    return <BudgetsSkeleton />;
  }

  return (
    <>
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
        <View style={styles.summaryBlock}>
          <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>Spent this month</Text>
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryTotal, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(totalSpent, currencyCode)}
            </Text>
            <Text style={[styles.summaryLeft, { color: totalLimit - totalSpent < 0 ? colors.neg : colors.textSecondary }]}>
              {formatCurrencyAmount(totalLimit - totalSpent, currencyCode)} left
            </Text>
          </View>
        </View>

        {budgets.length === 0 ? (
          <EmptyStateCard
            icon="pie-chart"
            message="No monthly budgets configured yet."
            actionLabel="Create Budget"
            onAction={openAdd}
          />
        ) : (
          <TonalCard style={styles.listCard}>
            {budgets.map((b, idx) => {
              const limit = Math.max(1, Number(b.totalLimit || b.monthlyLimit || 1));
              const rolloverAmt = Math.max(0, Number(b.totalLimit || 0) - Number(b.monthlyLimit || 0));
              const pct = Math.min(100, Math.round(((b.spent || 0) / limit) * 100));
              const over = (b.spent || 0) > limit;
              const catName = b.category?.name || "Category";
              return (
                <View
                  key={b.id}
                  style={[
                    styles.row,
                    idx < budgets.length - 1 ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider } : null,
                  ]}
                >
                  <Pressable onPress={() => openEdit(b)} style={{ flex: 1, minWidth: 0, gap: 8 }}>
                    <View style={styles.rowTop}>
                      <View style={styles.nameWrap}>
                        <Text style={[styles.catName, { color: colors.textPrimary }]} numberOfLines={1}>
                          {catName}
                        </Text>
                        {b.rollover ? (
                          <View style={[styles.rollPill, { backgroundColor: colors.bgElevated }]}>
                            <Text style={[styles.rollText, { color: colors.textSecondary }]}>
                              {rolloverAmt > 0 ? `+${formatCompactINR(rolloverAmt, currencyCode)}` : "Rollover"}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.amounts, { color: over ? colors.neg : colors.textPrimary }]}>
                        {formatCurrencyAmount(b.spent || 0, currencyCode)}{" "}
                        <Text style={{ color: colors.textMuted }}>/ {formatCurrencyAmount(limit, currencyCode)}</Text>
                      </Text>
                    </View>
                    <View style={[styles.track, { backgroundColor: colors.bgElevated }]}>
                      <View
                        style={[
                          styles.fill,
                          {
                            width: `${pct}%`,
                            backgroundColor: over ? colors.neg : pct > 85 ? colors.warn : colors.accent,
                          },
                        ]}
                      />
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`View ${catName} transactions`}
                    onPress={() => onJumpToTransactions(catName)}
                    style={[styles.txJumpBtn, { backgroundColor: colors.bgElevated }]}
                  >
                    <Feather name="file-text" size={14} color={colors.accent} />
                  </Pressable>
                </View>
              );
            })}
          </TonalCard>
        )}
      </ScrollView>

      <BottomSheet
        visible={sheetOpen}
        title={editing ? `${editing.category?.name || "Category"} Budget` : "New Budget"}
        subtitle="Monthly category cap with optional rollover"
        onClose={() => setSheetOpen(false)}
      >
        <View style={styles.formGap}>
          <DropdownSelect
            label="Category *"
            value={selectedCategoryId}
            options={categoryDropdownOptions}
            placeholder="Select a category"
            onChange={setSelectedCategoryId}
          />

          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Monthly Limit ({currencySymbol}) *</Text>
          <TextInput
            value={limitInput}
            onChangeText={(t) => setLimitInput(formatIndianAmountInput(t))}
            placeholder="e.g. 15,000"
            placeholderTextColor={colors.textMuted}
            keyboardType="numeric"
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />

          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.switchTitle, { color: colors.textPrimary }]}>Enable Rollover</Text>
              <Text style={[styles.switchSub, { color: colors.textMuted }]}>
                Carry unspent funds into next month
              </Text>
            </View>
            <NorthSwitch value={rollover} onValueChange={setRollover} />
          </View>

          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg, opacity: saving ? 0.6 : 1 }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>
                {editing ? "Update Budget" : "Create Budget"}
              </Text>
            )}
          </Pressable>

          {editing ? (
            <>
              <Pressable
                onPress={() => {
                  const name = editing.category?.name || "";
                  setSheetOpen(false);
                  if (name) onJumpToTransactions(name);
                }}
                style={[styles.secondaryBtn, { backgroundColor: colors.bgElevated }]}
              >
                <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                  View {editing.category?.name} Transactions (This Month) →
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setDeleteTarget(editing)}
                style={[styles.secondaryBtn, { backgroundColor: colors.negSoft }]}
              >
                <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                  Delete Budget
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      </BottomSheet>

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Delete Budget"
        description={`Delete the "${deleteTarget?.category?.name || "category"}" budget? Transactions remain untouched.`}
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  content: { paddingBottom: 120, gap: 16 },
  summaryBlock: { paddingHorizontal: 4, gap: 4 },
  summaryLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "500" },
  summaryRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 10 },
  summaryTotal: { fontFamily: "Inter", fontSize: 32, fontWeight: "400", letterSpacing: -0.6, fontVariant: ["tabular-nums"] },
  summaryLeft: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  listCard: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  nameWrap: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 },
  catName: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  rollPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  rollText: { fontFamily: "Inter", fontSize: 10, fontWeight: "500", fontVariant: ["tabular-nums"] },
  amounts: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 3 },
  txJumpBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  formGap: { gap: 12 },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  selectPill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  selectPillText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  textInput: { height: 48, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6 },
  switchTitle: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  switchSub: { fontFamily: "Inter", fontSize: 11, marginTop: 2 },
  primaryBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  secondaryBtn: { height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});

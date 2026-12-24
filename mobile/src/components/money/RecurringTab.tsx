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
import { DatePickerModal, fullDateLabel, toDateKey } from "../DatePickerModal";
import {
  BottomSheet,
  EmptyStateCard,
  NorthSwitch,
  TonalCard,
  useToast,
} from "../ui/NorthPrimitives";
import { RecurringSkeleton } from "../ui/NorthSkeletons";

type Subscription = {
  id: string;
  merchant: string;
  amount: number;
  interval: string;
  nextCharge?: string | null;
  active: boolean;
  includeInEf?: boolean;
  monthlyEquivalent?: number;
};

const INTERVALS = [
  { id: "weekly", label: "Weekly" },
  { id: "biweekly", label: "Biweekly" },
  { id: "monthly", label: "Monthly" },
  { id: "quarterly", label: "Quarterly" },
  { id: "annual", label: "Annual" },
];

function computeMonthlyEq(sub: Subscription): number {
  if (typeof sub.monthlyEquivalent === "number" && sub.monthlyEquivalent > 0) return sub.monthlyEquivalent;
  switch (sub.interval.toLowerCase()) {
    case "weekly":
      return (sub.amount * 52) / 12;
    case "biweekly":
      return (sub.amount * 26) / 12;
    case "quarterly":
      return sub.amount / 3;
    case "annual":
    case "yearly":
      return sub.amount / 12;
    default:
      return sub.amount;
  }
}

export function RecurringTab({ addTrigger }: { addTrigger: number }) {
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [items, setItems] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detecting, setDetecting] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Subscription | null>(null);
  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("");
  const [interval, setInterval] = useState("monthly");
  const [includeInEf, setIncludeInEf] = useState(true);
  const [active, setActive] = useState(true);
  const [nextCharge, setNextCharge] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Subscription | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(apiUrl("/api/subscriptions"));
      const data = await res.json();
      if (res.ok && data.ok !== false) {
        setItems(data.subscriptions || []);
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
    setMerchant("");
    setAmount("");
    setInterval("monthly");
    setIncludeInEf(true);
    setActive(true);
    setNextCharge("");
    setSheetOpen(true);
  }, []);

  const lastAddRef = useRef(addTrigger);
  useEffect(() => {
    if (addTrigger > lastAddRef.current) {
      lastAddRef.current = addTrigger;
      openAdd();
    }
  }, [addTrigger, openAdd]);

  const openEdit = (sub: Subscription) => {
    setEditing(sub);
    setMerchant(sub.merchant);
    setAmount(formatIndianAmountInput(String(sub.amount)));
    setInterval(sub.interval || "monthly");
    setIncludeInEf(sub.includeInEf !== false);
    setActive(sub.active !== false);
    setNextCharge(sub.nextCharge ? toDateKey(new Date(sub.nextCharge)) : "");
    setSheetOpen(true);
  };

  const handleSave = async () => {
    const amtNum = Number(parseIndianAmountInput(amount));
    if (!merchant.trim() || !Number.isFinite(amtNum) || amtNum <= 0) {
      showError("Invalid Entry", "Enter a valid payee name and positive amount.");
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const res = await fetch(apiUrl("/api/subscriptions"), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: editing.id,
            data: {
              merchant: merchant.trim(),
              amount: amtNum,
              interval,
              includeInEf,
              active,
              nextCharge: nextCharge ? new Date(nextCharge).toISOString() : null,
            },
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.ok === false) throw new Error(data?.error || "Failed to update commitment");
        showToast("Commitment updated", "success");
      } else {
        const res = await fetch(apiUrl("/api/subscriptions"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            merchant: merchant.trim(),
            amount: amtNum,
            interval,
            includeInEf,
            nextCharge: nextCharge ? new Date(nextCharge).toISOString() : undefined,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.ok === false) throw new Error(data?.error || "Failed to add commitment");
        showToast("Commitment added", "success");
      }
      clearClientCache();
      setSheetOpen(false);
      void load();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const toggleEfInline = async (sub: Subscription) => {
    try {
      const nextVal = sub.includeInEf === false;
      const res = await fetch(apiUrl("/api/subscriptions"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: sub.id, data: { includeInEf: nextVal } }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) throw new Error(data?.error || "Update failed");
      setItems((prev) => prev.map((x) => (x.id === sub.id ? { ...x, includeInEf: nextVal } : x)));
      clearClientCache();
      showToast(`${sub.merchant} ${nextVal ? "included in" : "excluded from"} EF`);
    } catch (e) {
      showError("Update Failed", e instanceof Error ? e.message : String(e));
    }
  };

  const runDetection = async () => {
    setDetecting(true);
    try {
      const res = await fetch(apiUrl("/api/subscriptions/detect"), { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) throw new Error(data?.error || "Detection failed");
      clearClientCache();
      await load();
      showToast("Scanned ledger · Up to date", "success");
    } catch (e) {
      showError("Detection Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDetecting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(apiUrl("/api/subscriptions"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deleteTarget.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) throw new Error(data?.error || "Delete failed");
      clearClientCache();
      setDeleteTarget(null);
      setSheetOpen(false);
      showToast("Commitment deleted");
      void load();
    } catch (e) {
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const monthlyTotal = useMemo(
    () => items.filter((s) => s.active).reduce((sum, s) => sum + computeMonthlyEq(s), 0),
    [items],
  );
  const efTotal = useMemo(
    () =>
      items
        .filter((s) => s.active && s.includeInEf !== false)
        .reduce((sum, s) => sum + computeMonthlyEq(s), 0),
    [items],
  );

  if (loading && items.length === 0) {
    return <RecurringSkeleton />;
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
        <TonalCard style={styles.summaryCard}>
          <View style={styles.summaryCol}>
            <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>Monthly commitments</Text>
            <Text style={[styles.summaryVal, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(Math.round(monthlyTotal), currencyCode)}
            </Text>
          </View>
          <View style={[styles.summaryCol, styles.summaryDiv, { borderLeftColor: colors.divider }]}>
            <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>Included in EF burn</Text>
            <Text style={[styles.summaryVal, { color: colors.pos }]}>
              {formatCurrencyAmount(Math.round(efTotal), currencyCode)}
            </Text>
          </View>
        </TonalCard>

        <View style={styles.actionRow}>
          <Pressable
            disabled={detecting}
            onPress={() => void runDetection()}
            style={[styles.detectBtn, { backgroundColor: colors.bgSurface, opacity: detecting ? 0.6 : 1 }]}
          >
            {detecting ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Feather name="refresh-cw" size={13} color={colors.accent} />
            )}
            <Text style={[styles.detectText, { color: colors.accent }]}>Run Detection</Text>
          </Pressable>
        </View>

        {items.length === 0 ? (
          <EmptyStateCard
            icon="repeat"
            message="No recurring commitments found."
            actionLabel="Add Commitment"
            onAction={openAdd}
          />
        ) : (
          <TonalCard style={styles.listCard}>
            {items.map((sub, idx) => {
              const inEf = sub.includeInEf !== false;
              const nextStr = sub.nextCharge
                ? new Date(sub.nextCharge).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
                : "—";
              return (
                <View
                  key={sub.id}
                  style={[
                    styles.row,
                    idx < items.length - 1 ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider } : null,
                  ]}
                >
                  <Pressable onPress={() => openEdit(sub)} style={{ flex: 1, opacity: sub.active ? 1 : 0.45 }}>
                    <Text style={[styles.merchant, { color: colors.textPrimary }]} numberOfLines={1}>
                      {sub.merchant}
                    </Text>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      {formatCurrencyAmount(sub.amount, currencyCode)} · {sub.interval} · Next {nextStr}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void toggleEfInline(sub)}
                    style={[
                      styles.efPill,
                      { backgroundColor: inEf ? colors.posSoft : colors.bgElevated },
                    ]}
                  >
                    <Text style={[styles.efPillText, { color: inEf ? colors.pos : colors.textMuted }]}>
                      {inEf ? "In EF" : "Excluded"}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </TonalCard>
        )}
      </ScrollView>

      <BottomSheet
        visible={sheetOpen}
        title={editing ? "Edit Commitment" : "Add Recurring Commitment"}
        subtitle="Tracks monthly cadence & emergency fund burn impact"
        onClose={() => setSheetOpen(false)}
      >
        <View style={styles.formGap}>
          <TextInput
            value={merchant}
            onChangeText={setMerchant}
            placeholder="Payee (e.g. Flat Rent, JioFiber, Maid)"
            placeholderTextColor={colors.textMuted}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <TextInput
            value={amount}
            onChangeText={(t) => setAmount(formatIndianAmountInput(t))}
            placeholder={`Amount (${currencySymbol})`}
            placeholderTextColor={colors.textMuted}
            keyboardType="numeric"
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Cadence</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {INTERVALS.map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => setInterval(opt.id)}
                style={[
                  styles.selectPill,
                  { backgroundColor: interval === opt.id ? colors.accentContainer : colors.bgElevated },
                ]}
              >
                <Text
                  style={[
                    styles.selectPillText,
                    { color: interval === opt.id ? colors.accentContainerText : colors.textSecondary },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <Pressable
            onPress={() => setPickerOpen(true)}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, justifyContent: "center" }]}
          >
            <Text style={{ color: nextCharge ? colors.textPrimary : colors.textMuted, fontFamily: "Inter", fontSize: 13 }}>
              Next charge: {nextCharge ? fullDateLabel(nextCharge) : "Optional"}
            </Text>
          </Pressable>

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.switchTitle, { color: colors.textPrimary }]}>Include in EF Burn</Text>
              <Text style={[styles.switchSub, { color: colors.textMuted }]}>Count toward emergency reserve target</Text>
            </View>
            <NorthSwitch value={includeInEf} onValueChange={setIncludeInEf} />
          </View>

          {editing ? (
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: colors.textPrimary }]}>Active</Text>
                <Text style={[styles.switchSub, { color: colors.textMuted }]}>Disable to pause tracking</Text>
              </View>
              <NorthSwitch value={active} onValueChange={setActive} />
            </View>
          ) : null}

          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>
                {editing ? "Save Changes" : "Save Commitment"}
              </Text>
            )}
          </Pressable>

          {editing ? (
            <Pressable
              onPress={() => setDeleteTarget(editing)}
              style={[styles.deleteBtn, { backgroundColor: colors.negSoft }]}
            >
              <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                Delete Commitment
              </Text>
            </Pressable>
          ) : null}
        </View>
      </BottomSheet>

      <DatePickerModal
        visible={pickerOpen}
        initialDate={nextCharge || toDateKey(new Date())}
        onClose={() => setPickerOpen(false)}
        onSelect={(key) => {
          setNextCharge(key);
          setPickerOpen(false);
        }}
      />

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Delete Commitment"
        description={`Delete "${deleteTarget?.merchant}"? This cannot be undone.`}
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
  summaryCard: { flexDirection: "row", padding: 16 },
  summaryCol: { flex: 1 },
  summaryDiv: { borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: 16 },
  summaryLabel: { fontFamily: "Inter", fontSize: 11 },
  summaryVal: { fontFamily: "Inter", fontSize: 20, fontWeight: "600", marginTop: 4, fontVariant: ["tabular-nums"] },
  actionRow: { flexDirection: "row", justifyContent: "flex-end" },
  detectBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  detectText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  listCard: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  merchant: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  meta: { fontFamily: "Inter", fontSize: 11, marginTop: 3, fontVariant: ["tabular-nums"] },
  efPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  efPillText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  formGap: { gap: 12 },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  textInput: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 13 },
  selectPill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  selectPillText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  switchTitle: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  switchSub: { fontFamily: "Inter", fontSize: 11, marginTop: 2 },
  primaryBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  deleteBtn: { height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});

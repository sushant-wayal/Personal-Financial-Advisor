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
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { apiUrl } from "../lib/apiBaseUrl";
import { clearClientCache } from "../lib/clientCache";
import { fetchClientLast90Stats } from "../lib/cycleStats";
import {
  DEFAULT_CURRENCY_CODE,
  formatCurrencyAmount,
  formatIndianAmountInput,
  parseIndianAmountInput,
  useCurrency,
} from "../providers/CurrencyProvider";
import { useUserProfile } from "../providers/UserProfileProvider";
import { useTheme } from "../providers/ThemeProvider";
import { useAlert } from "../providers/AlertProvider";
import { NorthHeader } from "../components/NorthHeader";
import { ConfirmModal } from "../components/ConfirmModal";
import {
  BottomSheet,
  GeminiAmbientGlow,
  NorthSwitch,
  TonalCard,
  TonalSub,
  useToast,
} from "../components/ui/NorthPrimitives";
import { SettingsSkeleton, SkeletonBar } from "../components/ui/NorthSkeletons";

type Profile = {
  ownerName?: string | null;
  currency?: string | null;
  balance?: number | null;
  brokerBalance?: number | null;
  monthlyIncome?: number | null;
  monthlyExpenses?: number | null;
  emergencyFundMonths?: number | null;
  efStrategy?: string | null;
  salaryCycleDays?: number | null;
};

type MemoryItem = {
  id: string;
  key: string;
  value: string;
  name?: string | null;
  tags?: string | null;
  expiryLabel?: string;
};

export default function SettingsScreen() {
  const router = useRouter();
  const { colors, isDark, toggleMode } = useTheme();
  const { currencyCode, setCurrencyCode } = useCurrency();
  const { ownerName, setOwnerName } = useUserProfile();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [profile, setProfile] = useState<Profile>({
    ownerName: ownerName || "",
    currency: currencyCode || DEFAULT_CURRENCY_CODE,
  });
  const [averagesLoading, setAveragesLoading] = useState(false);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [senderCount, setSenderCount] = useState(0);
  const [gmailStatusText, setGmailStatusText] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Profile Edit Sheet
  const [profileOpen, setProfileOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftCurrency, setDraftCurrency] = useState("INR");
  const [draftBalance, setDraftBalance] = useState("");
  const [draftBroker, setDraftBroker] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // AI Memory Sheet
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [editingMem, setEditingMem] = useState<MemoryItem | null>(null);
  const [memKey, setMemKey] = useState("");
  const [memValue, setMemValue] = useState("");
  const [memTags, setMemTags] = useState("");
  const [savingMem, setSavingMem] = useState(false);
  const [deleteMemTarget, setDeleteMemTarget] = useState<MemoryItem | null>(null);

  const load = useCallback(async () => {
    try {
      const [pRes, mRes, sRes, gRes] = await Promise.allSettled([
        fetch(apiUrl("/api/profile")).then((r) => r.json()),
        fetch(apiUrl("/api/ai/memory")).then((r) => r.json()),
        fetch(apiUrl("/api/gmail/senders")).then((r) => r.json()),
        fetch(apiUrl("/api/gmail/status")).then((r) => r.json()),
      ]);
      if (pRes.status === "fulfilled" && pRes.value?.profile) {
        const p = pRes.value.profile as Profile;
        setProfile(p);
        if (p.ownerName) setOwnerName(p.ownerName);
        if (p.currency) setCurrencyCode(p.currency);
        if (!pRes.value.averagesLive) {
          setAveragesLoading(true);
          setProfile((prev) => ({ ...prev, monthlyIncome: null, monthlyExpenses: null }));
          fetchClientLast90Stats(p.salaryCycleDays)
            .then((stats) =>
              setProfile((prev) => ({
                ...prev,
                monthlyIncome: stats.avg90Income,
                monthlyExpenses: stats.avg90Expenses,
              })),
            )
            .catch(() => {})
            .finally(() => setAveragesLoading(false));
        } else {
          setAveragesLoading(false);
        }
      }
      if (mRes.status === "fulfilled" && Array.isArray(mRes.value?.memories)) {
        setMemories(mRes.value.memories);
      }
      if (sRes.status === "fulfilled" && Array.isArray(sRes.value?.senders)) {
        setSenderCount(sRes.value.senders.length);
      }
      if (gRes.status === "fulfilled" && typeof gRes.value?.connected === "boolean") {
        setGmailStatusText(
          !gRes.value.connected
            ? "Not connected"
            : gRes.value.watchActive
              ? "Watch active"
              : "Watch expired",
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [setOwnerName, setCurrencyCode]);

  useEffect(() => {
    void load();
  }, [load]);

  const formatMaxTwoDecimals = (raw: number | null | undefined) => {
    const num = Number(raw ?? 0);
    if (!Number.isFinite(num)) return "0";
    return Number(num.toFixed(2)).toString();
  };

  const openProfileSheet = () => {
    setDraftName(profile.ownerName || "");
    setDraftCurrency(profile.currency || "INR");
    setDraftBalance(formatIndianAmountInput(formatMaxTwoDecimals(profile.balance)));
    setDraftBroker(formatIndianAmountInput(formatMaxTwoDecimals(profile.brokerBalance)));
    setProfileOpen(true);
  };

  const handleSaveProfile = async () => {
    setSavingProfile(true);
    try {
      const bal = Number(parseIndianAmountInput(draftBalance || "0"));
      const brk = Number(parseIndianAmountInput(draftBroker || "0"));
      const res = await fetch(apiUrl("/api/profile"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerName: draftName.trim(),
          currency: draftCurrency.trim().toUpperCase() || "INR",
          balance: Number.isFinite(bal) ? bal : 0,
          brokerBalance: Number.isFinite(brk) ? Math.max(0, brk) : 0,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.ok === false) throw new Error(payload?.error || "Failed to save profile");
      const next = payload.profile ?? profile;
      setProfile(next);
      if (next.ownerName !== undefined) setOwnerName(next.ownerName || "");
      if (next.currency) setCurrencyCode(next.currency);
      clearClientCache();
      setProfileOpen(false);
      showToast("Profile updated", "success");
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSavingProfile(false);
    }
  };

  const parseTagsField = (raw?: string | null): string => {
    if (!raw) return "";
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.join(", ") : String(parsed);
    } catch {
      return raw;
    }
  };

  const resetMemoryForm = () => {
    setEditingMem(null);
    setMemKey("");
    setMemValue("");
    setMemTags("");
  };

  const startEditMemory = (m: MemoryItem) => {
    setEditingMem(m);
    setMemKey(m.key);
    setMemValue(m.value);
    setMemTags(parseTagsField(m.tags));
  };

  const handleSaveMemory = async () => {
    if (!memValue.trim() || (!editingMem && !memKey.trim())) {
      showError("Missing Fields", "Enter both a rule key and value.");
      return;
    }
    setSavingMem(true);
    try {
      const tags = memTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const res = editingMem
        ? await fetch(apiUrl("/api/ai/memory"), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: editingMem.id, value: memValue.trim(), tags }),
          })
        : await fetch(apiUrl("/api/ai/memory"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: memKey.trim(), value: memValue.trim(), tags }),
          });
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.ok === false) {
        throw new Error(payload?.error || (editingMem ? "Failed to update memory" : "Failed to add memory"));
      }
      resetMemoryForm();
      showToast(editingMem ? "Memory updated" : "Memory saved", "success");
      void load();
    } catch (e) {
      showError("Error", e instanceof Error ? e.message : String(e));
    } finally {
      setSavingMem(false);
    }
  };

  const handleDeleteMemory = async () => {
    if (!deleteMemTarget) return;
    try {
      const res = await fetch(apiUrl(`/api/ai/memory?id=${encodeURIComponent(deleteMemTarget.id)}`), {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete memory");
      setMemories((prev) => prev.filter((m) => m.id !== deleteMemTarget.id));
      setDeleteMemTarget(null);
      showToast("Memory removed");
    } catch (e) {
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    }
  };

  const handleSyncGmail = async () => {
    setSyncing(true);
    try {
      const res = await fetch(apiUrl("/api/gmail/sync"), { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Sync failed");
      clearClientCache();
      const count = data?.processed?.length ?? data?.messageIds?.length ?? 0;
      showToast(`Gmail synced · ${count} msgs`, "success");
    } catch (e) {
      showError("Sync Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  };

  const rows: Array<{
    key: string;
    icon: React.ComponentProps<typeof Feather>["name"];
    label: string;
    meta: string;
    onPress: () => void;
  }> = [
    {
      key: "profile",
      icon: "user",
      label: "Profile & Currency",
      meta: `${profile.ownerName || "Owner"} · ${profile.currency || "INR"}`,
      onPress: openProfileSheet,
    },
    {
      key: "ef",
      icon: "shield",
      label: "Emergency Fund Config",
      meta: `${typeof profile.emergencyFundMonths === "number" ? `${profile.emergencyFundMonths}m` : "—"}${profile.efStrategy ? ` · ${profile.efStrategy.replace(/_/g, " ")}` : ""}`,
      onPress: () => router.push("/settings-ef"),
    },
    {
      key: "invest",
      icon: "sliders",
      label: "Investment & Strategy",
      meta: `${typeof profile.salaryCycleDays === "number" ? `${profile.salaryCycleDays}d cycle · ` : ""}phase & split ratios`,
      onPress: () => router.push("/settings-investment"),
    },
    {
      key: "senders",
      icon: "mail",
      label: "Gmail Senders & Sync",
      meta: `${senderCount} sender${senderCount === 1 ? "" : "s"}${gmailStatusText ? ` · ${gmailStatusText}` : ""}`,
      onPress: () => router.push("/settings-senders"),
    },
    {
      key: "memory",
      icon: "cpu",
      label: "AI Memory",
      meta: `${memories.length} saved rule${memories.length === 1 ? "" : "s"}`,
      onPress: () => setMemoryOpen(true),
    },
    {
      key: "export",
      icon: "download",
      label: "Export LLM Markdown",
      meta: "90-day context snapshot",
      onPress: () => router.push("/settings-export"),
    },
  ];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader title="Settings" showBack onBack={() => router.back()} showAsk={false} />

      {loading ? (
        <SettingsSkeleton />
      ) : (
        <View style={styles.bodyWrap}>
          <ScrollView
            style={{ flex: 1 }}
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
            {/* Appearance Switch */}
            <TonalCard style={styles.themeRow}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Feather name={isDark ? "moon" : "sun"} size={18} color={colors.accent} />
                <View>
                  <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>Dark Theme</Text>
                  <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                    {isDark ? "Tonal dark surface active" : "Clean light surface active"}
                  </Text>
                </View>
              </View>
              <NorthSwitch value={isDark} onValueChange={toggleMode} />
            </TonalCard>

            {/* Config Navigation */}
            <TonalCard style={styles.listCard}>
              {rows.map((r, idx) => (
                <Pressable
                  key={r.key}
                  onPress={r.onPress}
                  style={({ pressed }) => [
                    styles.row,
                    idx < rows.length - 1
                      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                      : null,
                    { opacity: pressed ? 0.78 : 1 },
                  ]}
                >
                  <Feather name={r.icon} size={18} color={colors.textSecondary} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>{r.label}</Text>
                    <Text style={[styles.rowMeta, { color: colors.textMuted }]} numberOfLines={1}>
                      {r.meta}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={16} color={colors.textMuted} />
                </Pressable>
              ))}
            </TonalCard>
          </ScrollView>

          <View style={[styles.footerBar, { borderTopColor: colors.divider, backgroundColor: colors.bgCanvas }]}>
            <Pressable
              onPress={() => {
                clearClientCache();
                showToast("Client cache cleared", "success");
              }}
              style={[styles.secBtn, { backgroundColor: colors.bgSurface, flex: 1 }]}
            >
              <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                Clear Cache
              </Text>
            </Pressable>
            <Pressable
              disabled={syncing}
              onPress={() => void handleSyncGmail()}
              style={[styles.primaryBtn, { backgroundColor: colors.ctaBg, flex: 1, opacity: syncing ? 0.65 : 1 }]}
            >
              {syncing ? (
                <ActivityIndicator size="small" color={colors.ctaText} />
              ) : (
                <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                  Sync Gmail
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      )}

      {/* Profile & Currency Sheet */}
      <BottomSheet
        visible={profileOpen}
        title="Profile & Currency"
        subtitle="Account balances & defaults"
        onClose={() => setProfileOpen(false)}
      >
        <View style={{ gap: 12 }}>
          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Owner Name</Text>
            <TextInput
              value={draftName}
              onChangeText={setDraftName}
              placeholder="Your name"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>
          <View style={styles.twoCol}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Currency</Text>
              <TextInput
                value={draftCurrency}
                onChangeText={setDraftCurrency}
                placeholder="INR"
                autoCapitalize="characters"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Liquid Cash</Text>
              <TextInput
                value={draftBalance}
                onChangeText={(t) => setDraftBalance(formatIndianAmountInput(t))}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
          </View>
          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Broker Balance (Groww / Zerodha)</Text>
            <TextInput
              value={draftBroker}
              onChangeText={(t) => setDraftBroker(formatIndianAmountInput(t))}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>
          <TonalSub style={{ padding: 12, gap: 6 }}>
            {averagesLoading ? (
              <>
                <SkeletonBar width="62%" height={12} />
                <SkeletonBar width="68%" height={12} />
              </>
            ) : (
              <>
                <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                  90d Avg Income: {typeof profile.monthlyIncome === "number" ? formatCurrencyAmount(profile.monthlyIncome, currencyCode) : "—"}
                </Text>
                <Text style={[styles.rowMeta, { color: colors.textMuted }]}>
                  90d Avg Expenses: {typeof profile.monthlyExpenses === "number" ? formatCurrencyAmount(profile.monthlyExpenses, currencyCode) : "—"}
                </Text>
              </>
            )}
          </TonalSub>
          <Pressable
            disabled={savingProfile}
            onPress={() => void handleSaveProfile()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {savingProfile ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                Save Profile
              </Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>

      {/* AI Memory Sheet */}
      <BottomSheet
        visible={memoryOpen}
        title="AI Memory"
        subtitle="Persistent notes & rules used by Advisor"
        onClose={() => {
          resetMemoryForm();
          setMemoryOpen(false);
        }}
      >
        <View style={{ gap: 14 }}>
          <View style={{ gap: 8 }}>
            <TextInput
              value={memKey}
              onChangeText={setMemKey}
              editable={!editingMem}
              placeholder="Key (e.g. liquid_floor)"
              placeholderTextColor={colors.textMuted}
              style={[
                styles.input,
                {
                  backgroundColor: colors.bgElevated,
                  color: editingMem ? colors.textMuted : colors.textPrimary,
                },
              ]}
            />
            <TextInput
              value={memValue}
              onChangeText={setMemValue}
              placeholder="Rule or preference value"
              placeholderTextColor={colors.textMuted}
              multiline
              style={[styles.input, { height: 68, paddingTop: 12, textAlignVertical: "top", backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
            <TextInput
              value={memTags}
              onChangeText={setMemTags}
              placeholder="Tags (comma-separated, optional)"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              {editingMem ? (
                <Pressable
                  onPress={resetMemoryForm}
                  style={[styles.secBtn, { backgroundColor: colors.bgElevated, paddingHorizontal: 18 }]}
                >
                  <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                    Cancel
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                disabled={savingMem}
                onPress={() => void handleSaveMemory()}
                style={[styles.primaryBtn, { backgroundColor: colors.ctaBg, flex: 1 }]}
              >
                {savingMem ? (
                  <ActivityIndicator size="small" color={colors.ctaText} />
                ) : (
                  <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                    {editingMem ? "Save Changes" : "Add Rule"}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>

          <TonalSub style={{ overflow: "hidden" }}>
            {memories.length === 0 ? (
              <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12, padding: 16, textAlign: "center" }}>
                No saved memories yet.
              </Text>
            ) : (
              memories.slice(0, 40).map((m, idx) => (
                <View
                  key={m.id}
                  style={[
                    styles.memRow,
                    idx < Math.min(memories.length, 40) - 1
                      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                      : null,
                  ]}
                >
                  <Pressable onPress={() => startEditMemory(m)} style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }} numberOfLines={1}>
                      {m.name || m.key}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11, marginTop: 2 }} numberOfLines={2}>
                      {m.value}
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => startEditMemory(m)} style={{ padding: 6 }} accessibilityLabel="Edit memory">
                    <Feather name="edit-2" size={14} color={colors.accent} />
                  </Pressable>
                  <Pressable onPress={() => setDeleteMemTarget(m)} style={{ padding: 6 }} accessibilityLabel="Delete memory">
                    <Feather name="trash-2" size={15} color={colors.neg} />
                  </Pressable>
                </View>
              ))
            )}
          </TonalSub>
        </View>
      </BottomSheet>

      <ConfirmModal
        visible={Boolean(deleteMemTarget)}
        title="Delete Memory"
        description={`Remove "${deleteMemTarget?.name || deleteMemTarget?.key}" from AI Memory?`}
        onConfirm={() => void handleDeleteMemory()}
        onCancel={() => setDeleteMemTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  bodyWrap: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 16 },
  footerBar: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 14, borderTopWidth: StyleSheet.hairlineWidth },
  themeRow: { padding: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  listCard: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 15 },
  rowTitle: { fontFamily: "Inter", fontSize: 14, fontWeight: "500" },
  rowMeta: { fontFamily: "Inter", fontSize: 11, marginTop: 2 },
  twoCol: { flexDirection: "row", gap: 10 },
  secBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  primaryBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  input: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 13 },
  memRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
});

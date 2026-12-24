import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { apiUrl } from "../lib/apiBaseUrl";
import { clearClientCache } from "../lib/clientCache";
import { formatCurrencyAmount, useCurrency } from "../providers/CurrencyProvider";
import { useTheme } from "../providers/ThemeProvider";
import { useAlert } from "../providers/AlertProvider";
import { NorthHeader } from "../components/NorthHeader";
import { GeminiAmbientGlow, TonalCard, TonalSub, useToast } from "../components/ui/NorthPrimitives";
import { SettingsSkeleton } from "../components/ui/NorthSkeletons";

type Profile = { emergencyFundMonths?: number | null; efStrategy?: string | null };
type EfStatus = {
  targetMonths: number;
  avgMonthlyExpenses: number;
  targetAmount: number;
  savedAmount: number;
  availableBalance?: number;
  progressPct: number;
  efMonthlyDrip?: number;
  availableGoalCapacity?: number;
  efBreakdown?: { essentialMonthlyBurnRate?: number };
};

const STRATEGIES = [
  { id: "BALANCED", label: "Balanced", hint: "70/30" },
  { id: "AGGRESSIVE_EF", label: "Aggressive", hint: "85/15" },
  { id: "ACCELERATED_GOALS", label: "Accelerated", hint: "50/50" },
  { id: "STRICT", label: "Strict", hint: "100/0" },
];

const normalizeCat = (v: string) => v.trim().replace(/\s+/g, " ");
const catKey = (v: string) => normalizeCat(v).toLowerCase();

export default function EFSettingsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingCats, setSavingCats] = useState(false);

  const [monthsText, setMonthsText] = useState("");
  const [strategy, setStrategy] = useState("");
  const [efStatus, setEfStatus] = useState<EfStatus | null>(null);
  const [availableCats, setAvailableCats] = useState<string[]>([]);
  const [defaultCats, setDefaultCats] = useState<string[]>([]);
  const [normCats, setNormCats] = useState<string[]>([]);
  const [essCats, setEssCats] = useState<string[]>([]);
  const [customCat, setCustomCat] = useState("");

  const load = useCallback(async () => {
    try {
      const [efRes, cfgRes] = await Promise.all([
        fetch(apiUrl("/api/emergency-fund")),
        fetch(apiUrl("/api/emergency-fund/config")),
      ]);
      const efJson = await efRes.json();
      const cfgJson = await cfgRes.json();
      if (efJson.ok) {
        setEfStatus(efJson);
        const p = efJson.profile as Profile | undefined;
        if (p?.emergencyFundMonths) setMonthsText(String(p.emergencyFundMonths));
        if (p?.efStrategy) setStrategy(p.efStrategy);
      }
      if (cfgJson.ok && cfgJson.config) {
        const cats = cfgJson.availableCategories ?? [];
        setAvailableCats(cats);
        setDefaultCats(cats);
        setNormCats(cfgJson.config.normalizedCategories ?? []);
        setEssCats(cfgJson.config.essentialCategories ?? []);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const normSet = new Set(normCats.map(catKey));
  const essSet = new Set(essCats.map(catKey));
  const defSet = new Set(defaultCats.map(catKey));

  const toggleNorm = (cat: string) => {
    const k = catKey(cat);
    if (normSet.has(k)) {
      setNormCats((p) => p.filter((c) => catKey(c) !== k));
      setEssCats((p) => p.filter((c) => catKey(c) !== k));
    } else {
      setNormCats((p) => [...p, cat]);
    }
  };

  const toggleEss = (cat: string) => {
    const k = catKey(cat);
    if (essSet.has(k)) {
      setEssCats((p) => p.filter((c) => catKey(c) !== k));
    } else {
      setEssCats((p) => [...p, cat]);
      if (!normSet.has(k)) setNormCats((p) => [...p, cat]);
    }
  };

  const addCustom = () => {
    const cleaned = normalizeCat(customCat);
    const k = catKey(cleaned);
    if (!cleaned) return;
    if (!availableCats.some((c) => catKey(c) === k)) setAvailableCats((p) => [...p, cleaned]);
    if (!normSet.has(k)) setNormCats((p) => [...p, cleaned]);
    setCustomCat("");
  };

  const saveProfileConfig = async () => {
    const parsedMonths = parseInt(monthsText, 10);
    if (!Number.isInteger(parsedMonths) || parsedMonths < 3) {
      showError("Invalid Target", "Enter an integer coverage target of at least 3 months.");
      return;
    }
    if (!strategy) {
      showError("Select Strategy", "Choose an allocation strategy before saving.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(apiUrl("/api/profile"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emergencyFundMonths: parsedMonths, efStrategy: strategy }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) throw new Error(json?.error || "Save failed");
      clearClientCache();
      showToast("Emergency reserve saved", "success");
      void load();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const persistCategories = async (body: { reset: true } | { normalizedCategories: string[]; essentialCategories: string[] }) => {
    setSavingCats(true);
    try {
      const res = await fetch(apiUrl("/api/emergency-fund/config"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Failed to save categories");
      if (json.availableCategories) setAvailableCats(json.availableCategories);
      if (json.config) {
        setNormCats(json.config.normalizedCategories ?? []);
        setEssCats(json.config.essentialCategories ?? []);
      }
      if (json.emergencyFund) setEfStatus(json.emergencyFund);
      clearClientCache();
      showToast("reset" in body ? "Categories reset" : "Burn categories saved", "success");
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSavingCats(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader title="Emergency Fund" showBack onBack={() => router.back()} showAsk={false} />
      {loading ? (
        <SettingsSkeleton />
      ) : (
        <KeyboardAwareScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          enableOnAndroid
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
          <TonalCard style={styles.card}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={[styles.title, { color: colors.textPrimary }]}>Coverage Target</Text>
                <Text style={[styles.meta, { color: colors.textMuted }]}>Minimum 3 months</Text>
              </View>
              <View style={styles.unitRow}>
                <TextInput
                  value={monthsText}
                  onChangeText={setMonthsText}
                  keyboardType="number-pad"
                  style={[styles.numInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
                />
                <Text style={[styles.meta, { color: colors.textMuted }]}>mo</Text>
              </View>
            </View>

            <Text style={[styles.label, { color: colors.textMuted }]}>Allocation Strategy (EF / Goals)</Text>
            <View style={styles.stratGrid}>
              {STRATEGIES.map((s) => {
                const active = strategy === s.id;
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => setStrategy(s.id)}
                    style={[
                      styles.stratPill,
                      { backgroundColor: active ? colors.accentContainer : colors.bgElevated },
                    ]}
                  >
                    <Text style={[styles.stratLabel, { color: active ? colors.accentContainerText : colors.textPrimary }]}>
                      {s.label}
                    </Text>
                    <Text style={[styles.stratHint, { color: active ? colors.accentContainerText : colors.textMuted }]}>
                      {s.hint}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {efStatus ? (
              <TonalSub style={{ padding: 12, gap: 6 }}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>Normalized burn</Text>
                  <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                    {formatCurrencyAmount(efStatus.avgMonthlyExpenses, currencyCode)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>Essential burn</Text>
                  <Text style={[styles.kvVal, { color: colors.pos }]}>
                    {formatCurrencyAmount(efStatus.efBreakdown?.essentialMonthlyBurnRate ?? 0, currencyCode)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>Target reserve</Text>
                  <Text style={[styles.kvVal, { color: colors.accent }]}>
                    {formatCurrencyAmount(efStatus.targetAmount, currencyCode)}
                  </Text>
                </View>
              </TonalSub>
            ) : null}

            <Pressable
              disabled={saving}
              onPress={() => void saveProfileConfig()}
              style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.ctaText} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>Save Reserve Config</Text>
              )}
            </Pressable>
          </TonalCard>

          {/* Burn Rate Categories */}
          <TonalCard style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[styles.title, { color: colors.textPrimary }]}>Burn Rate Categories</Text>
                <Text style={[styles.meta, { color: colors.textMuted }]}>
                  Enabling Essential also enables Normalized.
                </Text>
              </View>
              <Pressable
                disabled={savingCats}
                onPress={() => void persistCategories({ reset: true })}
                style={[styles.resetPill, { backgroundColor: colors.bgElevated }]}
              >
                <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 11, fontWeight: "600" }}>
                  Reset
                </Text>
              </Pressable>
            </View>

            <View style={styles.catHeader}>
              <Text style={[styles.catHeadLabel, { color: colors.textMuted, flex: 1 }]}>Category</Text>
              <Text style={[styles.catHeadLabel, { color: colors.textMuted, width: 72, textAlign: "center" }]}>Norm</Text>
              <Text style={[styles.catHeadLabel, { color: colors.textMuted, width: 72, textAlign: "center" }]}>Ess</Text>
            </View>

            <View>
              {availableCats.map((cat) => {
                const k = catKey(cat);
                const inNorm = normSet.has(k);
                const inEss = essSet.has(k);
                const isCustom = !defSet.has(k);
                return (
                  <View key={k} style={[styles.catRow, { borderTopColor: colors.divider }]}>
                    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 12 }} numberOfLines={1}>
                        {cat}
                      </Text>
                      {isCustom ? (
                        <Pressable
                          onPress={() => {
                            setAvailableCats((p) => p.filter((c) => catKey(c) !== k));
                            setNormCats((p) => p.filter((c) => catKey(c) !== k));
                            setEssCats((p) => p.filter((c) => catKey(c) !== k));
                          }}
                        >
                          <Feather name="x" size={14} color={colors.neg} />
                        </Pressable>
                      ) : null}
                    </View>
                    <Pressable
                      onPress={() => toggleNorm(cat)}
                      style={[
                        styles.togglePill,
                        { backgroundColor: inNorm ? colors.warnSoft : colors.bgElevated },
                      ]}
                    >
                      <Text style={{ color: inNorm ? colors.warn : colors.textMuted, fontFamily: "Inter", fontSize: 10, fontWeight: "700" }}>
                        {inNorm ? "ON" : "OFF"}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => toggleEss(cat)}
                      style={[
                        styles.togglePill,
                        { backgroundColor: inEss ? colors.posSoft : colors.bgElevated },
                      ]}
                    >
                      <Text style={{ color: inEss ? colors.pos : colors.textMuted, fontFamily: "Inter", fontSize: 10, fontWeight: "700" }}>
                        {inEss ? "ON" : "OFF"}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>

            <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput
                value={customCat}
                onChangeText={setCustomCat}
                placeholder="Custom category..."
                placeholderTextColor={colors.textMuted}
                style={[styles.customInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
              <Pressable onPress={addCustom} style={[styles.addBtn, { backgroundColor: colors.bgElevated }]}>
                <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>Add</Text>
              </Pressable>
            </View>

            <Pressable
              disabled={savingCats}
              onPress={() =>
                void persistCategories({
                  normalizedCategories: normCats,
                  essentialCategories: essCats,
                })
              }
              style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
            >
              {savingCats ? (
                <ActivityIndicator size="small" color={colors.ctaText} />
              ) : (
                <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>Save Categories</Text>
              )}
            </Pressable>
          </TonalCard>
        </KeyboardAwareScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 16 },
  card: { padding: 18, gap: 14 },
  title: { fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" },
  meta: { fontFamily: "Inter", fontSize: 11 },
  label: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  unitRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  numInput: { width: 64, height: 40, borderRadius: 12, textAlign: "center", fontFamily: "Inter", fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  stratGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stratPill: { width: "48%", borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12, gap: 2 },
  stratLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  stratHint: { fontFamily: "Inter", fontSize: 10, fontVariant: ["tabular-nums"] },
  kvVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  primaryBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  resetPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  catHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 4 },
  catHeadLabel: { fontFamily: "Inter", fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  catRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth },
  togglePill: { width: 72, paddingVertical: 6, borderRadius: 999, alignItems: "center" },
  customInput: { flex: 1, height: 42, borderRadius: 14, paddingHorizontal: 12, fontFamily: "Inter", fontSize: 12 },
  addBtn: { paddingHorizontal: 16, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});

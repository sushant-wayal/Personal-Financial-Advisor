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
import { useRouter } from "expo-router";
import { apiUrl } from "../lib/apiBaseUrl";
import { clearClientCache } from "../lib/clientCache";
import { useTheme } from "../providers/ThemeProvider";
import { useAlert } from "../providers/AlertProvider";
import { NorthHeader } from "../components/NorthHeader";
import { GeminiAmbientGlow, TonalCard, TonalSub, useToast } from "../components/ui/NorthPrimitives";
import { SettingsSkeleton } from "../components/ui/NorthSkeletons";

type Profile = {
  salaryCycleDays?: number | null;
  crisisInvestableRate?: number | null;
  efBuildingInvestableRate?: number | null;
  wealthBuildingInvestableRate?: number | null;
  goalSprintInvestableRate?: number | null;
  crisisStockRate?: number | null;
  efBuildingStockRate?: number | null;
  wealthBuildingStockRate?: number | null;
  goalSprintStockRate?: number | null;
  stockCarryForwardPct?: number | null;
  stdEquityPct?: number | null;
  stdDebtPct?: number | null;
  stdGoldPct?: number | null;
  consEquityPct?: number | null;
  consDebtPct?: number | null;
  consGoldPct?: number | null;
  equityNifty50Pct?: number | null;
  equityNiftyNext50Pct?: number | null;
  equityMidcapPct?: number | null;
};

function NumField({
  label,
  value,
  onChange,
  suffix = "%",
  dotColor,
}: {
  label: string;
  value: number | null | undefined;
  onChange: (n: number) => void;
  suffix?: string;
  dotColor?: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.fieldRow}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
        {dotColor ? <View style={[styles.colorDot, { backgroundColor: dotColor }]} /> : null}
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <View style={[styles.numWrap, { backgroundColor: colors.bgElevated }]}>
        <TextInput
          value={typeof value === "number" ? String(value) : ""}
          placeholder="—"
          placeholderTextColor={colors.textMuted}
          onChangeText={(t) => {
            const n = Number(t.replace(/[^\d.]/g, ""));
            onChange(Number.isFinite(n) ? n : 0);
          }}
          keyboardType="numeric"
          style={[styles.numInput, { color: colors.textPrimary }]}
        />
        <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11 }}>{suffix}</Text>
      </View>
    </View>
  );
}

export default function InvestmentSettingsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [profile, setProfile] = useState<Profile>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(apiUrl("/api/profile"));
      const json = await res.json();
      if (res.ok && json?.profile) setProfile(json.profile);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setField = (k: keyof Profile, v: number) => setProfile((p) => ({ ...p, [k]: v }));

  const numOrZero = (v: number | null | undefined) => (typeof v === "number" ? v : 0);
  const wbSum = numOrZero(profile.wealthBuildingInvestableRate) + numOrZero(profile.wealthBuildingStockRate);
  const gsSum = numOrZero(profile.goalSprintInvestableRate) + numOrZero(profile.goalSprintStockRate);
  const efSum = numOrZero(profile.efBuildingInvestableRate) + numOrZero(profile.efBuildingStockRate);
  const crSum = numOrZero(profile.crisisInvestableRate) + numOrZero(profile.crisisStockRate);
  const anyPhaseExceeded = wbSum > 100 || gsSum > 100 || efSum > 100 || crSum > 100;

  const clamp100 = (n: number) => Math.max(0, Math.min(100, Number(n || 0)));

  const handleSave = async () => {
    if (anyPhaseExceeded) {
      showError("Allocation Exceeds 100%", "Ensure MF % + Stock % is ≤ 100% for every financial phase.");
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, number> = {};
      if (typeof profile.salaryCycleDays === "number") {
        payload.salaryCycleDays = Math.max(30, Math.min(33, profile.salaryCycleDays));
      }
      const rateKeys: Array<keyof Profile> = [
        "efBuildingInvestableRate",
        "goalSprintInvestableRate",
        "wealthBuildingInvestableRate",
        "crisisInvestableRate",
        "efBuildingStockRate",
        "goalSprintStockRate",
        "wealthBuildingStockRate",
        "crisisStockRate",
        "stockCarryForwardPct",
        "stdEquityPct",
        "stdDebtPct",
        "stdGoldPct",
        "consEquityPct",
        "consDebtPct",
        "consGoldPct",
        "equityNifty50Pct",
        "equityNiftyNext50Pct",
        "equityMidcapPct",
      ];
      for (const k of rateKeys) {
        if (typeof profile[k] === "number") payload[k] = clamp100(profile[k] as number);
      }
      const res = await fetch(apiUrl("/api/profile"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) throw new Error(json?.error || "Failed to save strategy");
      clearClientCache();
      showToast("Investment strategy saved", "success");
      void load();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader title="Investment Strategy" showBack onBack={() => router.back()} showAsk={false} />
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
            <View style={styles.sectionHead}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>Pay Cycle</Text>
              <View style={[styles.pillBadge, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.pillBadgeText, { color: colors.accent }]}>CADENCE</Text>
              </View>
            </View>
            <NumField
              label="Cycle length (30–33 days)"
              value={profile.salaryCycleDays}
              suffix="d"
              dotColor={colors.accent}
              onChange={(v) => setField("salaryCycleDays", v)}
            />
            <NumField
              label="Unused stock carry-forward"
              value={profile.stockCarryForwardPct}
              dotColor={colors.warn}
              onChange={(v) => setField("stockCarryForwardPct", v)}
            />
          </TonalCard>

          <TonalCard style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>MF Investable Rates</Text>
              <View style={[styles.pillBadge, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.pillBadgeText, { color: colors.accent }]}>MUTUAL FUNDS</Text>
              </View>
            </View>
            <NumField label="Wealth Building" value={profile.wealthBuildingInvestableRate} dotColor={colors.pos} onChange={(v) => setField("wealthBuildingInvestableRate", v)} />
            <NumField label="Goal Sprint" value={profile.goalSprintInvestableRate} dotColor={colors.warn} onChange={(v) => setField("goalSprintInvestableRate", v)} />
            <NumField label="EF Building" value={profile.efBuildingInvestableRate} dotColor={colors.accent} onChange={(v) => setField("efBuildingInvestableRate", v)} />
            <NumField label="Crisis" value={profile.crisisInvestableRate} dotColor={colors.neg} onChange={(v) => setField("crisisInvestableRate", v)} />
          </TonalCard>

          <TonalCard style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>Stock Phase Rates</Text>
              <View style={[styles.pillBadge, { backgroundColor: colors.posSoft }]}>
                <Text style={[styles.pillBadgeText, { color: colors.pos }]}>DIRECT EQUITY</Text>
              </View>
            </View>
            <NumField label="Wealth Building" value={profile.wealthBuildingStockRate} dotColor={colors.pos} onChange={(v) => setField("wealthBuildingStockRate", v)} />
            <NumField label="Goal Sprint" value={profile.goalSprintStockRate} dotColor={colors.warn} onChange={(v) => setField("goalSprintStockRate", v)} />
            <NumField label="EF Building" value={profile.efBuildingStockRate} dotColor={colors.accent} onChange={(v) => setField("efBuildingStockRate", v)} />
            <NumField label="Crisis" value={profile.crisisStockRate} dotColor={colors.neg} onChange={(v) => setField("crisisStockRate", v)} />
          </TonalCard>

          <TonalSub style={[styles.checkCard, { backgroundColor: anyPhaseExceeded ? colors.negSoft : colors.posSoft }]}>
            <Text style={{ color: anyPhaseExceeded ? colors.neg : colors.pos, fontFamily: "Inter", fontSize: 12, fontWeight: "700" }}>
              {anyPhaseExceeded ? "Constraint violation: MF + Stock > 100%" : "All phase caps valid (MF + Stock ≤ 100%)"}
            </Text>
            <View style={styles.capMeters}>
              {[
                { key: "WB", sum: wbSum, color: colors.pos },
                { key: "GS", sum: gsSum, color: colors.warn },
                { key: "EF", sum: efSum, color: colors.accent },
                { key: "CR", sum: crSum, color: colors.neg },
              ].map((m) => (
                <View key={m.key} style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 10, fontWeight: "600" }}>{m.key}</Text>
                    <Text style={{ color: m.sum > 100 ? colors.neg : colors.textPrimary, fontFamily: "Inter", fontSize: 10, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{m.sum}%</Text>
                  </View>
                  <View style={[styles.meterTrack, { backgroundColor: colors.bgSurface }]}>
                    <View style={[styles.meterFill, { width: `${Math.min(100, m.sum)}%`, backgroundColor: m.sum > 100 ? colors.neg : m.color }]} />
                  </View>
                </View>
              ))}
            </View>
          </TonalSub>

          <TonalCard style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>Standard Asset Split</Text>
              <View style={[styles.pillBadge, { backgroundColor: colors.posSoft }]}>
                <Text style={[styles.pillBadgeText, { color: colors.pos }]}>WEALTH</Text>
              </View>
            </View>
            <NumField label="Equity" value={profile.stdEquityPct} dotColor={colors.accent} onChange={(v) => setField("stdEquityPct", v)} />
            <NumField label="Debt" value={profile.stdDebtPct} dotColor={colors.pos} onChange={(v) => setField("stdDebtPct", v)} />
            <NumField label="Gold" value={profile.stdGoldPct} dotColor={colors.warn} onChange={(v) => setField("stdGoldPct", v)} />
          </TonalCard>

          <TonalCard style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>Conservative (EF Building) Split</Text>
              <View style={[styles.pillBadge, { backgroundColor: colors.warnSoft }]}>
                <Text style={[styles.pillBadgeText, { color: colors.warn }]}>DEFENSIVE</Text>
              </View>
            </View>
            <NumField label="Equity" value={profile.consEquityPct} dotColor={colors.accent} onChange={(v) => setField("consEquityPct", v)} />
            <NumField label="Debt" value={profile.consDebtPct} dotColor={colors.pos} onChange={(v) => setField("consDebtPct", v)} />
            <NumField label="Gold" value={profile.consGoldPct} dotColor={colors.warn} onChange={(v) => setField("consGoldPct", v)} />
          </TonalCard>

          <TonalCard style={styles.card}>
            <View style={styles.sectionHead}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>Equity Sub-Breakdown</Text>
              <View style={[styles.pillBadge, { backgroundColor: colors.accentSoft }]}>
                <Text style={[styles.pillBadgeText, { color: colors.accent }]}>INDEX MIX</Text>
              </View>
            </View>
            <NumField label="Nifty 50" value={profile.equityNifty50Pct} dotColor={colors.accent} onChange={(v) => setField("equityNifty50Pct", v)} />
            <NumField label="Nifty Next 50" value={profile.equityNiftyNext50Pct} dotColor="#9B72CB" onChange={(v) => setField("equityNiftyNext50Pct", v)} />
            <NumField label="Midcap 150" value={profile.equityMidcapPct} dotColor={colors.warn} onChange={(v) => setField("equityMidcapPct", v)} />
          </TonalCard>

          <Pressable
            disabled={saving || anyPhaseExceeded}
            onPress={() => void handleSave()}
            style={[
              styles.primaryBtn,
              {
                backgroundColor: anyPhaseExceeded ? colors.bgElevated : colors.ctaBg,
                opacity: saving ? 0.65 : 1,
              },
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={{ color: anyPhaseExceeded ? colors.neg : colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                {anyPhaseExceeded ? "Fix Allocation (> 100%)" : "Save Strategy"}
              </Text>
            )}
          </Pressable>
        </KeyboardAwareScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 14 },
  card: { padding: 18, gap: 10 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  pillBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillBadgeText: { fontFamily: "Inter", fontSize: 9, fontWeight: "700", letterSpacing: 0.6 },
  colorDot: { width: 8, height: 8, borderRadius: 4 },
  title: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  fieldRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  fieldLabel: { fontFamily: "Inter", fontSize: 13, flex: 1 },
  numWrap: { flexDirection: "row", alignItems: "center", gap: 4, height: 38, paddingHorizontal: 12, borderRadius: 12, minWidth: 82 },
  numInput: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", minWidth: 42, textAlign: "right", fontVariant: ["tabular-nums"], paddingVertical: 0 },
  checkCard: { padding: 14, gap: 10 },
  capMeters: { flexDirection: "row", gap: 10 },
  meterTrack: { height: 5, borderRadius: 3, overflow: "hidden" },
  meterFill: { height: "100%", borderRadius: 3 },
  primaryBtn: { height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
});

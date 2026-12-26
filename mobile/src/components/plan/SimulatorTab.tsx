import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { apiUrl } from "../../lib/apiBaseUrl";
import {
  formatCurrencyAmount,
  formatIndianAmountInput,
  parseIndianAmountInput,
  useCurrency,
} from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { RangeSlider, SegmentedTabs, TonalCard, progressColor } from "../ui/NorthPrimitives";

type ModeKey = "whatif" | "afford";
type ScenarioKey = "capacity-delta" | "spending-reduction" | "large-expense";

type AffordResult = {
  affordabilityScore: number;
  impactOnRunway: number;
  health: {
    runwayMonths: number;
    emergencyFund: number;
  };
  goalImpacts: Array<{
    id: string;
    title: string;
    delayMonths: number | null;
    monthlyContribution: number;
    newEta: string | null;
  }>;
};

type WhatIfImpact = {
  goalId: string;
  goalTitle: string;
  oldETA?: { months: number | null; eta: string | null } | null;
  newETA?: { months: number | null; eta: string | null } | null;
  daysDelta: number;
  summary: string;
};

type WhatIfScenario = {
  description: string;
  newMonthlyCapacity: number;
  impacts: WhatIfImpact[];
  allocationTradeoffs?: string[];
};

const SCENARIOS: Array<{ id: ScenarioKey; label: string; unit: string; min: number; max: number; step: number }> = [
  { id: "capacity-delta", label: "+ Savings", unit: "/mo", min: 5000, max: 60000, step: 2500 },
  { id: "spending-reduction", label: "Cut Spend", unit: "/mo", min: 5000, max: 40000, step: 2500 },
  { id: "large-expense", label: "One-Time", unit: "now", min: 25000, max: 400000, step: 25000 },
];

const AFFORD_PRESETS = [5000, 15000, 50000, 100000];

export function SimulatorTab() {
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();

  const [mode, setMode] = useState<ModeKey>("whatif");
  const [scenario, setScenario] = useState<ScenarioKey>("capacity-delta");
  const [amount, setAmount] = useState(25000);
  const [amountText, setAmountText] = useState("25,000");
  const [labelInput, setLabelInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WhatIfScenario | null>(null);

  const [affordText, setAffordText] = useState("15,000");
  const [affordLoading, setAffordLoading] = useState(false);
  const [affordError, setAffordError] = useState<string | null>(null);
  const [affordResult, setAffordResult] = useState<AffordResult | null>(null);

  const cur = SCENARIOS.find((s) => s.id === scenario) ?? SCENARIOS[0];

  const runAffordability = useCallback(async (price: number) => {
    if (!Number.isFinite(price) || price <= 0) {
      setAffordError("Enter a positive purchase amount.");
      return;
    }
    setAffordLoading(true);
    setAffordError(null);
    try {
      const res = await fetch(apiUrl("/api/affordability/evaluate"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.ok === false) {
        throw new Error(payload?.error || "Evaluation failed");
      }
      setAffordResult(payload as AffordResult);
    } catch (e) {
      setAffordError(e instanceof Error ? e.message : String(e));
    } finally {
      setAffordLoading(false);
    }
  }, []);

  const runSim = useCallback(
    async (targetScenario: ScenarioKey, amt: number) => {
      if (!Number.isFinite(amt) || amt <= 0) {
        setError("Enter a positive amount.");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const body =
          targetScenario === "capacity-delta"
            ? { scenario: targetScenario, amount: amt }
            : targetScenario === "spending-reduction"
              ? { scenario: targetScenario, categoryName: labelInput.trim() || "discretionary", amount: amt }
              : { scenario: targetScenario, expenseName: labelInput.trim() || "purchase", amount: amt };
        const res = await fetch(apiUrl("/api/goals/what-if"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || payload?.error) {
          throw new Error(payload?.error || "Simulation failed");
        }
        setResult(payload.scenario as WhatIfScenario);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [labelInput],
  );

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <SegmentedTabs
        compact
        value={mode}
        onChange={setMode}
        tabs={[
          { id: "whatif", label: "What-If" },
          { id: "afford", label: "Can I Afford?" },
        ]}
      />

      {mode === "afford" ? (
        <>
          <TonalCard style={styles.card}>
            <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Purchase price</Text>
            <TextInput
              value={affordText}
              onChangeText={(t) => setAffordText(formatIndianAmountInput(t))}
              placeholder={`Amount (${currencySymbol})`}
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
            <View style={styles.scenRow}>
              {AFFORD_PRESETS.map((p) => (
                <Pressable
                  key={p}
                  onPress={() => setAffordText(formatIndianAmountInput(String(p)))}
                  style={[styles.scenPill, { backgroundColor: colors.bgElevated }]}
                >
                  <Text style={[styles.scenText, { color: colors.textSecondary }]}>
                    {currencySymbol}{p >= 100000 ? `${p / 100000}L` : `${p / 1000}k`}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              disabled={affordLoading}
              onPress={() => void runAffordability(Number(parseIndianAmountInput(affordText)))}
              style={[styles.runBtn, { backgroundColor: colors.ctaBg, opacity: affordLoading ? 0.65 : 1 }]}
            >
              {affordLoading ? (
                <ActivityIndicator size="small" color={colors.ctaText} />
              ) : (
                <Text style={[styles.runBtnText, { color: colors.ctaText }]}>Check Affordability</Text>
              )}
            </Pressable>
          </TonalCard>

          {affordError ? (
            <TonalCard style={[styles.errorCard, { backgroundColor: colors.negSoft }]}>
              <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 12 }}>{affordError}</Text>
            </TonalCard>
          ) : null}

          {affordResult ? (
            <>
              <TonalCard style={styles.card}>
                <View style={styles.amountHead}>
                  <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Affordability score</Text>
                  <Text
                    style={[
                      styles.amtValue,
                      { color: progressColor(affordResult.affordabilityScore, colors) },
                    ]}
                  >
                    {Math.round(affordResult.affordabilityScore)}/100
                  </Text>
                </View>
                <View style={styles.amountHead}>
                  <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Runway impact</Text>
                  <Text style={[styles.resCap, { color: colors.textPrimary }]}>
                    {affordResult.health.runwayMonths.toFixed(1)} mo →{" "}
                    <Text style={{ color: affordResult.impactOnRunway >= 3 ? colors.pos : colors.neg, fontWeight: "600" }}>
                      {affordResult.impactOnRunway.toFixed(1)} mo
                    </Text>
                  </Text>
                </View>
              </TonalCard>

              {(affordResult.goalImpacts ?? []).length > 0 ? (
                <>
                  <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>Impact on goals</Text>
                  <TonalCard style={styles.listCard}>
                    {affordResult.goalImpacts.map((g, idx) => (
                      <View
                        key={`${g.id}-${idx}`}
                        style={[
                          styles.impRow,
                          idx < affordResult.goalImpacts.length - 1
                            ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                            : null,
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.impTitle, { color: colors.textPrimary }]}>{g.title}</Text>
                          <Text style={[styles.impSub, { color: colors.textMuted }]}>
                            {formatCurrencyAmount(g.monthlyContribution, currencyCode)}/mo
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.impDelta,
                            { color: g.delayMonths && g.delayMonths > 0 ? colors.warn : colors.textMuted },
                          ]}
                        >
                          {g.delayMonths === null ? "Funded" : `+${g.delayMonths.toFixed(1)} mo delay`}
                        </Text>
                      </View>
                    ))}
                  </TonalCard>
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <>
      <TonalCard style={styles.card}>
        <View style={styles.scenRow}>
          {SCENARIOS.map((s) => {
            const active = scenario === s.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => {
                  setScenario(s.id);
                  const clamped = Math.max(s.min, Math.min(s.max, amount));
                  setAmount(clamped);
                  setAmountText(formatIndianAmountInput(String(clamped)));
                  setResult(null);
                }}
                style={[
                  styles.scenPill,
                  { backgroundColor: active ? colors.accentContainer : colors.bgElevated },
                ]}
              >
                <Text
                  style={[
                    styles.scenText,
                    { color: active ? colors.accentContainerText : colors.textSecondary },
                  ]}
                >
                  {s.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.amountHead}>
          <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Amount</Text>
          <View style={styles.amtDisplay}>
            <Text style={[styles.amtValue, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(amount, currencyCode)}
            </Text>
            <Text style={[styles.amtUnit, { color: colors.textMuted }]}>{cur.unit}</Text>
          </View>
        </View>

        <RangeSlider
          value={Math.max(cur.min, Math.min(cur.max, amount))}
          min={cur.min}
          max={cur.max}
          step={cur.step}
          onChange={(val) => {
            setAmount(val);
            setAmountText(formatIndianAmountInput(String(val)));
          }}
        />

        <TextInput
          value={amountText}
          onChangeText={(t) => {
            setAmountText(formatIndianAmountInput(t));
            const n = Number(parseIndianAmountInput(t));
            if (Number.isFinite(n) && n > 0) setAmount(n);
          }}
          placeholder={`Exact amount (${currencySymbol})`}
          placeholderTextColor={colors.textMuted}
          keyboardType="numeric"
          style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
        />

        {scenario !== "capacity-delta" ? (
          <TextInput
            value={labelInput}
            onChangeText={setLabelInput}
            placeholder={scenario === "spending-reduction" ? "Category (default: discretionary)" : "Expense name (default: purchase)"}
            placeholderTextColor={colors.textMuted}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
        ) : null}

        <Pressable
          disabled={loading}
          onPress={() => void runSim(scenario, Number(parseIndianAmountInput(amountText)) || amount)}
          style={[styles.runBtn, { backgroundColor: colors.ctaBg, opacity: loading ? 0.65 : 1 }]}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.ctaText} />
          ) : (
            <Text style={[styles.runBtnText, { color: colors.ctaText }]}>Simulate Impact</Text>
          )}
        </Pressable>
      </TonalCard>

      {error ? (
        <TonalCard style={[styles.errorCard, { backgroundColor: colors.negSoft }]}>
          <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 12 }}>{error}</Text>
        </TonalCard>
      ) : null}

      {result ? (
        <>
          <View style={styles.resMeta}>
            <Text style={[styles.resDesc, { color: colors.textPrimary }]}>{result.description}</Text>
            <Text style={[styles.resCap, { color: colors.textMuted }]}>
              New monthly capacity: {formatCurrencyAmount(result.newMonthlyCapacity, currencyCode)}
            </Text>
          </View>

          <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>Projected goal impact</Text>
          <TonalCard style={styles.listCard}>
            {(result.impacts ?? []).map((imp, idx) => {
              const color =
                imp.daysDelta > 0 ? colors.pos : imp.daysDelta < 0 ? colors.neg : colors.textMuted;
              const oldM = imp.oldETA?.months;
              const newM = imp.newETA?.months;
              return (
                <View
                  key={`${imp.goalId}-${idx}`}
                  style={[
                    styles.impRow,
                    idx < result.impacts.length - 1
                      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                      : null,
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.impTitle, { color: colors.textPrimary }]}>{imp.goalTitle}</Text>
                    <Text style={[styles.impSub, { color: colors.textMuted }]}>
                      {typeof oldM === "number" && typeof newM === "number" ? `${oldM}m → ${newM}m` : imp.summary}
                    </Text>
                  </View>
                  <Text style={[styles.impDelta, { color }]}>{imp.summary}</Text>
                </View>
              );
            })}
          </TonalCard>

          {(result.allocationTradeoffs ?? []).length > 0 ? (
            <TonalCard style={styles.card}>
              <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Allocation tradeoffs</Text>
              {(result.allocationTradeoffs ?? []).map((t, i) => (
                <Text key={i} style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 12, lineHeight: 17 }}>
                  • {t}
                </Text>
              ))}
            </TonalCard>
          ) : null}
        </>
      ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 120, gap: 14 },
  card: { padding: 18, gap: 14 },
  scenRow: { flexDirection: "row", gap: 6 },
  scenPill: { flex: 1, paddingVertical: 9, borderRadius: 999, alignItems: "center" },
  scenText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  amountHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  labelMuted: { fontFamily: "Inter", fontSize: 12, fontWeight: "500" },
  amtDisplay: { flexDirection: "row", alignItems: "baseline", gap: 4 },
  amtValue: { fontFamily: "Inter", fontSize: 22, fontWeight: "500", fontVariant: ["tabular-nums"] },
  amtUnit: { fontFamily: "Inter", fontSize: 12 },
  textInput: { height: 44, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 13, fontVariant: ["tabular-nums"] },
  runBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  runBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  errorCard: { padding: 14, borderRadius: 16 },
  resMeta: { paddingHorizontal: 4, gap: 3 },
  resDesc: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  resCap: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  sectionLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", paddingHorizontal: 4 },
  listCard: { overflow: "hidden" },
  impRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
  impTitle: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  impSub: { fontFamily: "Inter", fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
  impDelta: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", textAlign: "right", maxWidth: "45%" },
});

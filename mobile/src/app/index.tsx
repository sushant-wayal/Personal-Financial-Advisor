import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Animated,
  Easing,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { apiUrl } from "../lib/apiBaseUrl";
import { fetchCachedValue } from "../lib/clientCache";
import { fetchClientLast90Stats } from "../lib/cycleStats";
import { formatCurrencyAmount, useCurrency } from "../providers/CurrencyProvider";
import { useUserProfile } from "../providers/UserProfileProvider";
import { useTheme } from "../providers/ThemeProvider";
import { useAdvisorContext } from "../providers/AdvisorProvider";
import { NorthHeader } from "../components/NorthHeader";
import { NoriMascot } from "../components/NoriMascot";
import {
  GeminiAmbientGlow,
  MotionReveal,
  SegmentedTabs,
  TonalCard,
  TonalSub,
  formatCompactINR,
  formatSplitAmount,
} from "../components/ui/NorthPrimitives";
import { HomeSkeleton, SkeletonBar } from "../components/ui/NorthSkeletons";

type BalanceData = { balance: number; lastMonthDelta: number; percentChange: number };
type SavingsData = {
  monthlyIncome: number;
  monthlyExpenses: number;
  monthlySavings: number;
  savingsRate: number;
  savingsMessage: string;
  currentMonthSavingsRate: number;
};
type BurnData = { burnRate: number; burnRateChangeDirection: string };
type RunwayData = { runwayMonths: number | null };
type MonthlyPoint = { month: string; income: number; expense: number };
type CategoryPoint = { name: string; value: number };
type HeatmapPoint = { date: string; amount: number; weekday: number; weekIndex: number };
type SeasonalityData = {
  peakWeekday?: { day: string; value: number } | null;
  peakMonth?: { month: string; value: number } | null;
  weekendShare?: number;
};
type AccelerationData = {
  recentAverage: number;
  previousAverage: number;
  previousWindowHasData: boolean;
  accelerationPercent: number;
  direction: "increase" | "decrease" | "neutral";
};
type Insight = { id?: string; type?: string; message: string; score?: number | null };
type LastCycleData = {
  cycleDays: number;
  income: number;
  expenses: number;
  surplus: number;
  startDate?: string;
  endDate?: string;
};
type CashflowRange = "3m" | "6m" | "1y" | "all";
const CASHFLOW_RANGES: ReadonlyArray<{ id: CashflowRange; label: string }> = [
  { id: "3m", label: "3M" },
  { id: "6m", label: "6M" },
  { id: "1y", label: "1Y" },
  { id: "all", label: "All" },
];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY_HEADERS = ["S", "M", "T", "W", "T", "F", "S"];

function formatMonthYearLong(raw: string): string {
  const m = raw.match(/^(\d{4})-(\d{1,2})$/);
  if (m) {
    const idx = Number(m[2]) - 1;
    if (idx >= 0 && idx < 12) return `${MONTH_NAMES[idx]}, ${m[1]}`;
  }
  return raw;
}

function formatMonthAxisLabel(raw: string, includeYear: boolean): string {
  const m = raw.match(/^(\d{4})-(\d{1,2})$/);
  if (m) {
    const idx = Number(m[2]) - 1;
    if (idx >= 0 && idx < 12) {
      return includeYear ? `${MONTH_SHORT[idx]} '${m[1].slice(2)}` : MONTH_SHORT[idx];
    }
  }
  return raw.slice(0, 3);
}

function formatOrdinalDayMonth(raw: string): string {
  const m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return raw;
  const day = Number(m[3]);
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return raw;
  const mod100 = day % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? "th"
      : day % 10 === 1
        ? "st"
        : day % 10 === 2
          ? "nd"
          : day % 10 === 3
            ? "rd"
            : "th";
  return `${day}${suffix} ${MONTH_NAMES[monthIdx]}`;
}

type DashboardData = {
  balance: BalanceData | null;
  savings: SavingsData | null;
  lastCycle: LastCycleData | null;
  burn: BurnData | null;
  runway: RunwayData | null;
  monthly: MonthlyPoint[];
  categories: CategoryPoint[];
  heatmap: HeatmapPoint[];
  seasonality: SeasonalityData | null;
  acceleration: AccelerationData | null;
  insights: Insight[];
  profile?: { ownerName?: string; currency?: string } | null;
};

type QuickSignals = {
  cyclePending: boolean;
  cycleAmount: number;
  pendingBuys: number;
  openIpos: number;
};

async function loadDashboard(force = false): Promise<DashboardData> {
  return fetchCachedValue(
    "dashboard-v2",
    async () => {
      const response = await fetch(apiUrl("/api/dashboard/overview"));
      if (!response.ok) throw new Error("Failed to load dashboard");
      const payload = await response.json();
      const data = (payload.data ?? payload) as DashboardData;
      return {
        balance: data.balance ?? null,
        savings: data.savings ?? null,
        lastCycle: data.lastCycle ?? null,
        burn: data.burn ?? null,
        runway: data.runway ?? null,
        monthly: Array.isArray(data.monthly) ? data.monthly : [],
        categories: Array.isArray(data.categories) ? data.categories : [],
        heatmap: Array.isArray(data.heatmap) ? data.heatmap : [],
        seasonality: data.seasonality ?? null,
        acceleration: data.acceleration ?? null,
        insights: Array.isArray(data.insights) ? data.insights : [],
        profile: data.profile ?? null,
      };
    },
    { force, ttlMs: 30_000 },
  );
}

async function loadQuickSignals(): Promise<QuickSignals> {
  const [invRes, stockRes, ipoRes] = await Promise.allSettled([
    fetch(apiUrl("/api/investments")).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("/api/stock-intelligence/recommendations")).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("/api/ipo-intelligence/recommendations")).then((r) => (r.ok ? r.json() : null)),
  ]);

  const inv = invRes.status === "fulfilled" ? invRes.value?.suggestion : null;
  const stockRun = stockRes.status === "fulfilled" ? stockRes.value?.run : null;
  const ipoRun = ipoRes.status === "fulfilled" ? ipoRes.value?.run : null;

  const recs = Array.isArray(stockRun?.recommendations) ? stockRun.recommendations : [];
  const pendingBuys = recs.filter((r: { type?: string; status?: string }) => r.type === "BUY" && r.status !== "INVESTED").length;
  const openIpos = Array.isArray(ipoRun?.openIpos) ? ipoRun.openIpos.length : 0;

  return {
    cyclePending: Boolean(inv && inv.status !== "INVESTED" && Number(inv.totalInvestable || 0) > 0),
    cycleAmount: Number(inv?.totalInvestable || 0),
    pendingBuys,
    openIpos,
  };
}

function CashflowChart({
  data,
  selectedIndex,
}: {
  data: MonthlyPoint[];
  selectedIndex: number;
}) {
  const { colors } = useTheme();
  const [chartWidth, setChartWidth] = useState(0);
  const [reveal] = useState(() => new Animated.Value(0));
  const seriesKey = useMemo(
    () => data.map((m) => `${m.month}:${m.income}:${m.expense}`).join("|"),
    [data],
  );

  useEffect(() => {
    reveal.setValue(0);
    const anim = Animated.timing(reveal, {
      toValue: 1,
      duration: 720,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [seriesKey, reveal]);

  const curtainTx = reveal.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(1, chartWidth)],
  });

  const w = 320;
  const h = 112;
  const padX = 14;
  const padY = 14;

  const maxV = Math.max(1, ...data.flatMap((m) => [m.income || 0, m.expense || 0])) * 1.1;
  const stepX = data.length > 1 ? (w - padX * 2) / (data.length - 1) : 0;

  const ptsInc = data.map((m, i) => [
    padX + i * stepX,
    h - padY - ((m.income || 0) / maxV) * (h - padY * 2),
  ] as [number, number]);
  const ptsExp = data.map((m, i) => [
    padX + i * stepX,
    h - padY - ((m.expense || 0) / maxV) * (h - padY * 2),
  ] as [number, number]);

  const toSmoothPath = (pts: Array<[number, number]>) => {
    if (pts.length === 0) return "";
    let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const cx = ((x0 + x1) / 2).toFixed(1);
      d += ` C ${cx} ${y0.toFixed(1)}, ${cx} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    return d;
  };

  const incPath = toSmoothPath(ptsInc);
  const expPath = toSmoothPath(ptsExp);
  const areaPath =
    ptsInc.length > 1
      ? `${incPath} L ${ptsInc[ptsInc.length - 1][0]} ${h} L ${ptsInc[0][0]} ${h} Z`
      : "";
  const safeIdx = Math.max(0, Math.min(data.length - 1, selectedIndex));
  const [sx, syInc] = ptsInc[safeIdx] ?? [0, 0];
  const [, syExp] = ptsExp[safeIdx] ?? [0, 0];

  return (
    <View
      onLayout={(e) => setChartWidth(e.nativeEvent.layout.width)}
      style={{ overflow: "hidden", position: "relative" }}
    >
      <Svg viewBox={`0 0 ${w} ${h}`} width="100%" height={114}>
        {ptsInc.length > 0 ? (
          <Line
            x1={sx}
            y1={6}
            x2={sx}
            y2={h - 4}
            stroke={colors.dividerStrong}
            strokeWidth={1}
            strokeDasharray="2,3"
          />
        ) : null}
        {areaPath ? <Path d={areaPath} fill={colors.accentSoft} /> : null}
        {incPath ? (
          <Path d={incPath} fill="none" stroke={colors.accent} strokeWidth={2.2} strokeLinecap="round" />
        ) : null}
        {expPath ? (
          <Path
            d={expPath}
            fill="none"
            stroke={colors.textMuted}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeDasharray="3,3"
          />
        ) : null}
        {ptsInc[safeIdx] ? (
          <>
            <Circle cx={sx} cy={syInc} r={4.5} fill={colors.accent} stroke={colors.bgSurface} strokeWidth={2} />
            <Circle cx={sx} cy={syExp} r={3.5} fill={colors.textPrimary} stroke={colors.bgSurface} strokeWidth={1.5} />
          </>
        ) : null}
      </Svg>
      {chartWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: colors.bgSurface,
              transform: [{ translateX: curtainTx }],
            },
          ]}
        />
      ) : null}
    </View>
  );
}

function CategoryDonut({ categories }: { categories: CategoryPoint[] }) {
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const total = categories.reduce((sum, c) => sum + (c.value || 0), 0);
  const top = useMemo(() => {
    const sorted = [...categories].filter((c) => c.value > 0).sort((a, b) => b.value - a.value);
    if (sorted.length <= 5) return sorted;
    const head = sorted.slice(0, 4);
    const otherValue = sorted.slice(4).reduce((s, c) => s + c.value, 0);
    return [...head, { name: "Other", value: otherValue }];
  }, [categories]);

  const r = 44;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <View style={styles.donutRow}>
      <View style={styles.donutWrap}>
        <Svg viewBox="0 0 116 116" width={116} height={116}>
          <Circle cx={58} cy={58} r={r} fill="none" stroke={colors.bgElevated} strokeWidth={13} />
          {total > 0
            ? top.map((c, idx) => {
                const pct = c.value / total;
                const dash = pct * circ;
                const gap = Math.max(0, dash - 2.2);
                const seg = (
                  <Circle
                    key={c.name}
                    cx={58}
                    cy={58}
                    r={r}
                    fill="none"
                    stroke={colors.chartPalette[idx % colors.chartPalette.length]}
                    strokeWidth={13}
                    strokeDasharray={`${gap.toFixed(2)} ${(circ - gap).toFixed(2)}`}
                    strokeDashoffset={(-offset).toFixed(2)}
                    rotation={-90}
                    origin="58,58"
                  />
                );
                offset += dash;
                return seg;
              })
            : null}
        </Svg>
        <View style={styles.donutCenter}>
          <Text style={[styles.donutLabel, { color: colors.textMuted }]}>30d spend</Text>
          <Text style={[styles.donutTotal, { color: colors.textPrimary }]}>
            {formatCompactINR(total, currencyCode)}
          </Text>
        </View>
      </View>

      <View style={styles.donutLegend}>
        {top.length === 0 ? (
          <Text style={[styles.mutedText, { color: colors.textMuted }]}>No spending data yet.</Text>
        ) : (
          top.map((c, idx) => {
            const pct = total > 0 ? Math.round((c.value / total) * 100) : 0;
            return (
              <View key={c.name} style={styles.legendRow}>
                <View style={styles.legendLeft}>
                  <View
                    style={[
                      styles.legendDot,
                      { backgroundColor: colors.chartPalette[idx % colors.chartPalette.length] },
                    ]}
                  />
                  <Text style={[styles.legendName, { color: colors.textPrimary }]} numberOfLines={1}>
                    {c.name}
                  </Text>
                </View>
                <Text style={[styles.legendPct, { color: colors.textMuted }]}>{pct}%</Text>
              </View>
            );
          })
        )}
      </View>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const { setOwnerName } = useUserProfile();
  const { openAdvisor } = useAdvisorContext();

  const [data, setData] = useState<DashboardData | null>(null);
  const [quickSignals, setQuickSignals] = useState<QuickSignals>({
    cyclePending: false,
    cycleAmount: 0,
    pendingBuys: 0,
    openIpos: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analyticsTab, setAnalyticsTab] = useState<"cashflow" | "patterns">("cashflow");
  const [cashflowRange, setCashflowRange] = useState<CashflowRange>("6m");
  const [rangeSeries, setRangeSeries] = useState<MonthlyPoint[] | null>(null);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [selectedCashflowIdx, setSelectedCashflowIdx] = useState<number | null>(null);
  const [selectedHeatCell, setSelectedHeatCell] = useState<HeatmapPoint | null>(null);
  const [fallbackLastCycle, setFallbackLastCycle] = useState<LastCycleData | null>(null);
  const [cycleLoading, setCycleLoading] = useState(false);
  const [monthEndForecast, setMonthEndForecast] = useState<{
    balance: number;
    remainingDays?: number;
    expectedRemainingIncome?: number;
    expectedRemainingScheduled?: number;
    expectedRemainingVariable?: number;
    rangeLow?: number;
    rangeHigh?: number;
    confidenceLevel?: "HIGH" | "MEDIUM" | "LOW";
    weekendFactor?: number;
    scheduledItems?: Array<{ label: string; amount: number; dueDate: string }>;
    pendingInflows?: Array<{ label: string; amount: number; expectedDate: string }>;
    salaryStatus?: string;
    salaryExpectedDay?: number | null;
  } | null>(null);
  const [forecastExpanded, setForecastExpanded] = useState(false);

  const load = useCallback(async (force = false) => {
    try {
      setError(null);
      const result = await loadDashboard(force);
      setData(result);
      if (result.profile?.ownerName) setOwnerName(result.profile.ownerName);
      if (!result.lastCycle) {
        setCycleLoading(true);
        fetch(apiUrl("/api/profile"))
          .then((r) => (r.ok ? r.json() : null))
          .then((pj) => {
            const p = pj?.profile;
            const cfgDays = p?.autoSalaryCycle === false ? p?.salaryCycleDays : null;
            return fetchClientLast90Stats(cfgDays);
          })
          .then((stats) => setFallbackLastCycle(stats.lastCycle))
          .catch(() => {})
          .finally(() => setCycleLoading(false));
      } else {
        setFallbackLastCycle(null);
        setCycleLoading(false);
      }
      loadQuickSignals().then(setQuickSignals).catch(() => {});
      fetch(apiUrl("/api/prediction/monthEnd"))
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          const res = json?.result;
          const val = res?.currentBalance;
          if (typeof val === "number" && Number.isFinite(val)) {
            setMonthEndForecast({
              balance: val,
              remainingDays: typeof res?.remainingDays === "number" ? res.remainingDays : undefined,
              expectedRemainingIncome: typeof res?.expectedRemainingIncome === "number" ? res.expectedRemainingIncome : undefined,
              expectedRemainingScheduled: typeof res?.expectedRemainingScheduled === "number" ? res.expectedRemainingScheduled : undefined,
              expectedRemainingVariable: typeof res?.expectedRemainingVariable === "number" ? res.expectedRemainingVariable : undefined,
              rangeLow: typeof res?.range?.low === "number" ? res.range.low : undefined,
              rangeHigh: typeof res?.range?.high === "number" ? res.range.high : undefined,
              confidenceLevel: res?.confidence?.level,
              weekendFactor: typeof res?.weekendFactor === "number" ? res.weekendFactor : undefined,
              scheduledItems: Array.isArray(res?.scheduledItems) ? res.scheduledItems : undefined,
              pendingInflows: Array.isArray(res?.pendingInflows) ? res.pendingInflows : undefined,
              salaryStatus: res?.salaryInfo?.status,
              salaryExpectedDay: res?.salaryInfo?.expectedDay ?? null,
            });
          }
        })
        .catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [setOwnerName]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const handleSelectCashflowRange = useCallback(async (range: CashflowRange) => {
    setCashflowRange(range);
    if (range === "3m" && data && data.monthly.length >= 3) {
      const sliced = data.monthly.slice(-3);
      setRangeSeries(sliced);
      setSelectedCashflowIdx(sliced.length - 1);
      return;
    }
    if (range === "6m" && data && data.monthly.length >= 6) {
      const sliced = data.monthly.slice(-6);
      setRangeSeries(sliced);
      setSelectedCashflowIdx(sliced.length - 1);
      return;
    }
    if (range === "1y" && data && data.monthly.length > 0) {
      setRangeSeries(null);
      setSelectedCashflowIdx(data.monthly.length - 1);
      return;
    }
    setRangeLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/analytics/monthly?range=${range}`));
      const json = await res.json();
      if (res.ok && Array.isArray(json?.data) && json.data.length > 0) {
        setRangeSeries(json.data as MonthlyPoint[]);
        setSelectedCashflowIdx(json.data.length - 1);
      } else if (data?.monthly.length) {
        setRangeSeries(data.monthly);
        setSelectedCashflowIdx(data.monthly.length - 1);
      }
    } catch {
      if (data?.monthly.length) {
        setRangeSeries(data.monthly);
        setSelectedCashflowIdx(data.monthly.length - 1);
      }
    } finally {
      setRangeLoading(false);
    }
  }, [data]);

  const monthLabel = useMemo(
    () => new Date().toLocaleDateString("en-IN", { month: "short", year: "numeric" }),
    [],
  );

  const balance = data?.balance?.balance;
  const splitBalance = typeof balance === "number" ? formatSplitAmount(balance, currencyCode) : null;
  const rawSavingsRate = data?.savings?.currentMonthSavingsRate ?? data?.savings?.savingsRate;
  const savingsRate = typeof rawSavingsRate === "number" ? Math.round(rawSavingsRate) : null;
  const burnRate = data?.burn?.burnRate ?? null;
  const runwayMonths = data?.runway?.runwayMonths ?? null;

  const activeCycle = data?.lastCycle ?? fallbackLastCycle;
  const cycleDays = activeCycle?.cycleDays ?? null;
  const cycleIncome = activeCycle?.income ?? null;
  const cycleExpenses = activeCycle?.expenses ?? null;
  const surplus = activeCycle ? activeCycle.surplus : null;

  const cashflowSeries = useMemo(() => {
    if (rangeSeries) return rangeSeries;
    const all = data?.monthly ?? [];
    if (cashflowRange === "3m") return all.slice(-3);
    if (cashflowRange === "6m") return all.slice(-6);
    return all;
  }, [rangeSeries, data?.monthly, cashflowRange]);
  const safeCashflowIdx = Math.max(
    0,
    Math.min(cashflowSeries.length - 1, selectedCashflowIdx ?? cashflowSeries.length - 1),
  );
  const selMonth = cashflowSeries[safeCashflowIdx] ?? null;
  const topInsight = data?.insights.find((i) => i.type === "ai_summary") ?? data?.insights[0] ?? null;

  const recentHeat = useMemo(() => (data?.heatmap ?? []).slice(-49), [data?.heatmap]);
  const heatMax = useMemo(() => Math.max(0, ...recentHeat.map((c) => c.amount)), [recentHeat]);
  const heatWeeks = useMemo(() => {
    if (recentHeat.length === 0) return [] as Array<Array<HeatmapPoint | null>>;
    const firstWeekday = Number.isInteger(recentHeat[0]?.weekday) ? recentHeat[0].weekday : 0;
    const padded: Array<HeatmapPoint | null> = [
      ...Array.from({ length: firstWeekday }, () => null),
      ...recentHeat,
    ];
    const rows: Array<Array<HeatmapPoint | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      const slice = padded.slice(i, i + 7);
      while (slice.length < 7) slice.push(null);
      rows.push(slice);
    }
    return rows;
  }, [recentHeat]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader
        title="North"
        subtitle={monthLabel}
        showProfile
        profileLoading={loading}
      />

      {loading && !data ? (
        <HomeSkeleton />
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: 116 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load(true);
              }}
              tintColor={colors.accent}
            />
          }
        >
          {error ? (
            <TonalCard style={[styles.errorCard, { backgroundColor: colors.negSoft }]}>
              <Text style={[styles.errorText, { color: colors.neg }]}>{error}</Text>
            </TonalCard>
          ) : null}

          {/* Hero Liquid Cash */}
          <MotionReveal delay={0} style={styles.hero}>
            <View style={styles.heroTop}>
              <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Liquid cash</Text>
              {cycleLoading && !activeCycle ? (
                <SkeletonBar width={104} height={22} radius={11} />
              ) : surplus !== null ? (
                <View
                  style={[
                    styles.surplusPill,
                    { backgroundColor: surplus >= 0 ? colors.posSoft : colors.negSoft },
                  ]}
                >
                  <Text
                    style={[
                      styles.surplusText,
                      { color: surplus >= 0 ? colors.pos : colors.neg },
                    ]}
                  >
                    {surplus >= 0 ? "+" : ""}
                    {formatCompactINR(surplus, currencyCode)} surplus
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={styles.heroAmountRow}>
              {splitBalance ? (
                <>
                  <Text style={[styles.heroPrefix, { color: colors.textMuted }]}>{splitBalance.prefix}</Text>
                  <Text style={[styles.heroDigits, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit>
                    {splitBalance.digits}
                  </Text>
                </>
              ) : (
                <SkeletonBar width={180} height={38} radius={10} />
              )}
            </View>
            {cycleLoading && !activeCycle ? (
              <View style={styles.heroMetaRow}>
                <SkeletonBar width={84} height={12} />
                <SkeletonBar width={84} height={12} />
                <SkeletonBar width={76} height={12} />
              </View>
            ) : (
              <View style={styles.heroMetaRow}>
                <Text style={[styles.heroMeta, { color: colors.textMuted }]}>
                  Income{" "}
                  <Text style={{ color: colors.textPrimary }}>
                    {cycleIncome !== null ? formatCompactINR(cycleIncome, currencyCode) : "—"}
                  </Text>
                </Text>
                <Text style={{ color: colors.dividerStrong }}>•</Text>
                <Text style={[styles.heroMeta, { color: colors.textMuted }]}>
                  Spent{" "}
                  <Text style={{ color: colors.textPrimary }}>
                    {cycleExpenses !== null ? formatCompactINR(cycleExpenses, currencyCode) : "—"}
                  </Text>
                </Text>
                {cycleDays ? (
                  <>
                    <Text style={{ color: colors.dividerStrong }}>•</Text>
                    <Text style={[styles.heroMeta, { color: colors.textMuted }]}>
                      Last {cycleDays}d cycle
                    </Text>
                  </>
                ) : null}
              </View>
            )}
          </MotionReveal>

          {/* 3-Column Metrics */}
          <MotionReveal delay={55}>
          <TonalCard style={styles.metricsCardOuter}>
            <View style={styles.metricsRow}>
              <View style={styles.metricCol}>
                <Text style={[styles.metricLabel, { color: colors.textMuted }]}>Savings</Text>
                <Text style={[styles.metricValue, { color: savingsRate === null ? colors.textMuted : savingsRate >= 0 ? colors.pos : colors.neg }]}>
                  {savingsRate === null ? "—" : `${savingsRate}%`}
                </Text>
              </View>
              <View style={[styles.metricCol, styles.metricDivider, { borderLeftColor: colors.divider }]}>
                <Text style={[styles.metricLabel, { color: colors.textMuted }]}>Burn / mo</Text>
                <Text style={[styles.metricValue, { color: colors.textPrimary }]}>
                  {burnRate === null ? "—" : formatCompactINR(burnRate, currencyCode)}
                </Text>
              </View>
              <View style={[styles.metricCol, styles.metricDivider, { borderLeftColor: colors.divider }]}>
                <Text style={[styles.metricLabel, { color: colors.textMuted }]}>Runway</Text>
                <Text style={[styles.metricValue, { color: colors.textPrimary }]}>
                  {runwayMonths === null ? "—" : `${runwayMonths.toFixed(1)} mo`}
                </Text>
              </View>
            </View>
            {monthEndForecast !== null ? (
              <View style={[styles.forecastWrap, { borderTopColor: colors.divider }]}>
                <Pressable
                  onPress={() => setForecastExpanded((v) => !v)}
                  style={styles.forecastStrip}
                  accessibilityRole="button"
                  accessibilityLabel="Toggle month-end forecast breakdown"
                >
                  <View style={styles.forecastLeft}>
                    <Text style={[styles.forecastLabel, { color: colors.textMuted }]}>
                      Month-end forecast
                      {typeof monthEndForecast.remainingDays === "number"
                        ? ` · ${monthEndForecast.remainingDays}d left`
                        : ""}
                    </Text>
                    {monthEndForecast.confidenceLevel ? (
                      <Text
                        style={[
                          styles.forecastBadge,
                          {
                            color:
                              monthEndForecast.confidenceLevel === "HIGH"
                                ? colors.pos
                                : monthEndForecast.confidenceLevel === "MEDIUM"
                                  ? colors.accent
                                  : colors.neg,
                          },
                        ]}
                      >
                        {monthEndForecast.confidenceLevel}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.forecastRight}>
                    <Text
                      style={[
                        styles.forecastValue,
                        {
                          color:
                            typeof balance === "number"
                              ? monthEndForecast.balance >= balance
                                ? colors.pos
                                : colors.neg
                              : colors.textPrimary,
                        },
                      ]}
                    >
                      {formatCompactINR(monthEndForecast.balance, currencyCode)}
                    </Text>
                    <Text style={[styles.forecastChevron, { color: colors.textMuted }]}>
                      {forecastExpanded ? "▲" : "▼"}
                    </Text>
                  </View>
                </Pressable>
                {forecastExpanded ? (
                  <View style={styles.forecastDetail}>
                    {typeof monthEndForecast.rangeLow === "number" &&
                    typeof monthEndForecast.rangeHigh === "number" ? (
                      <Text style={[styles.forecastHint, { color: colors.textMuted }]}>
                        Range {formatCompactINR(monthEndForecast.rangeLow, currencyCode)} –{" "}
                        {formatCompactINR(monthEndForecast.rangeHigh, currencyCode)}
                      </Text>
                    ) : null}
                    <View style={styles.forecastLine}>
                      <Text style={[styles.forecastDetailLabel, { color: colors.textMuted }]}>
                        Expected income
                        {monthEndForecast.salaryStatus === "overdue"
                          ? " (delayed)"
                          : monthEndForecast.salaryStatus === "received"
                            ? " (salary received)"
                            : monthEndForecast.salaryExpectedDay
                              ? ` (day ${monthEndForecast.salaryExpectedDay})`
                              : ""}
                      </Text>
                      <Text style={[styles.forecastDetailVal, { color: colors.pos }]}>
                        +{formatCompactINR(monthEndForecast.expectedRemainingIncome ?? 0, currencyCode)}
                      </Text>
                    </View>
                    <View style={styles.forecastLine}>
                      <Text style={[styles.forecastDetailLabel, { color: colors.textMuted }]}>
                        Scheduled bills & EMIs ({monthEndForecast.scheduledItems?.length ?? 0})
                      </Text>
                      <Text style={[styles.forecastDetailVal, { color: colors.neg }]}>
                        −{formatCompactINR(monthEndForecast.expectedRemainingScheduled ?? 0, currencyCode)}
                      </Text>
                    </View>
                    <View style={styles.forecastLine}>
                      <Text style={[styles.forecastDetailLabel, { color: colors.textMuted }]}>
                        Variable spend
                        {typeof monthEndForecast.weekendFactor === "number" &&
                        Math.abs(monthEndForecast.weekendFactor - 1) >= 0.1
                          ? ` (${monthEndForecast.weekendFactor.toFixed(1)}× wknd)`
                          : ""}
                      </Text>
                      <Text style={[styles.forecastDetailVal, { color: colors.neg }]}>
                        −{formatCompactINR(monthEndForecast.expectedRemainingVariable ?? 0, currencyCode)}
                      </Text>
                    </View>
                    {monthEndForecast.scheduledItems && monthEndForecast.scheduledItems.length > 0 ? (
                      <View style={[styles.forecastItemsBox, { borderTopColor: colors.divider }]}>
                        {monthEndForecast.scheduledItems.slice(0, 4).map((item, idx) => (
                          <View key={`${item.label}-${item.dueDate}-${idx}`} style={styles.forecastLine}>
                            <Text style={[styles.forecastHint, { color: colors.textSecondary }]} numberOfLines={1}>
                              {item.label} · {item.dueDate.slice(5)}
                            </Text>
                            <Text style={[styles.forecastHint, { color: colors.textSecondary }]}>
                              −{formatCompactINR(item.amount, currencyCode)}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                    {monthEndForecast.pendingInflows && monthEndForecast.pendingInflows.length > 0 ? (
                      <Text style={[styles.forecastHint, { color: colors.textMuted }]}>
                        Pending inflows (not counted):{" "}
                        {monthEndForecast.pendingInflows
                          .map((inf) => `${inf.label} +${formatCompactINR(inf.amount, currencyCode)}`)
                          .join(" · ")}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </TonalCard>
          </MotionReveal>

          {/* Contextual Action Pills */}
          {quickSignals.cyclePending || quickSignals.pendingBuys > 0 || quickSignals.openIpos > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
              style={{ marginHorizontal: -20 }}
            >
              {quickSignals.cyclePending ? (
                <Pressable
                  onPress={() => router.push({ pathname: "/wealth", params: { sub: "cycle" } })}
                  style={[styles.actionChip, { backgroundColor: colors.accentContainer }]}
                >
                  <Feather name="layers" size={14} color={colors.accentContainerText} />
                  <Text style={[styles.actionChipText, { color: colors.accentContainerText }]}>
                    Cycle · {formatCompactINR(quickSignals.cycleAmount, currencyCode)}
                  </Text>
                </Pressable>
              ) : null}
              {quickSignals.pendingBuys > 0 ? (
                <Pressable
                  onPress={() => router.push({ pathname: "/wealth", params: { sub: "stocks" } })}
                  style={[styles.actionChip, { backgroundColor: colors.bgSurface }]}
                >
                  <View style={[styles.liveDot, { backgroundColor: colors.pos }]} />
                  <Text style={[styles.actionChipText, { color: colors.textPrimary }]}>
                    {quickSignals.pendingBuys} stock BUY signal{quickSignals.pendingBuys === 1 ? "" : "s"}
                  </Text>
                </Pressable>
              ) : null}
              {quickSignals.openIpos > 0 ? (
                <Pressable
                  onPress={() => router.push({ pathname: "/wealth", params: { sub: "ipos" } })}
                  style={[styles.actionChip, { backgroundColor: colors.bgSurface }]}
                >
                  <Feather name="zap" size={14} color={colors.accent} />
                  <Text style={[styles.actionChipText, { color: colors.textSecondary }]}>
                    {quickSignals.openIpos} open IPO{quickSignals.openIpos === 1 ? "" : "s"}
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          ) : null}

          {/* Analytics Module */}
          <MotionReveal delay={110}>
          <TonalCard style={styles.sectionCard}>
            <View style={styles.sectionHead}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Analytics</Text>
              <View style={{ width: 176 }}>
                <SegmentedTabs
                  compact
                  value={analyticsTab}
                  onChange={setAnalyticsTab}
                  tabs={[
                    { id: "cashflow", label: "Cashflow" },
                    { id: "patterns", label: "30d Split" },
                  ]}
                />
              </View>
            </View>

            <MotionReveal key={analyticsTab} offsetY={6}>
            {analyticsTab === "cashflow" ? (
              cashflowSeries.length > 0 ? (
                <View style={{ gap: 10 }}>
                  <View style={styles.rangeRow}>
                    {CASHFLOW_RANGES.map((opt) => {
                      const active = cashflowRange === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          onPress={() => void handleSelectCashflowRange(opt.id)}
                          style={[
                            styles.rangePill,
                            { backgroundColor: active ? colors.accentContainer : colors.bgElevated },
                          ]}
                        >
                          <Text
                            style={[
                              styles.rangePillText,
                              { color: active ? colors.accentContainerText : colors.textMuted },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {selMonth ? (
                    <View style={{ gap: 2 }}>
                      <Text style={[styles.cfMonthTitle, { color: colors.textMuted }]}>
                        {formatMonthYearLong(selMonth.month)}
                      </Text>
                      <View style={styles.cfSummary}>
                        <Text
                          style={[
                            styles.cfDelta,
                            { color: selMonth.income - selMonth.expense >= 0 ? colors.textPrimary : colors.neg },
                          ]}
                        >
                          {selMonth.income - selMonth.expense >= 0 ? "+" : ""}
                          {formatCompactINR(selMonth.income - selMonth.expense, currencyCode)}
                        </Text>
                        <Text style={[styles.cfMeta, { color: colors.textMuted }]} numberOfLines={1}>
                          In {formatCompactINR(selMonth.income, currencyCode)} · Out{" "}
                          {formatCompactINR(selMonth.expense, currencyCode)}
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  {rangeLoading ? (
                    <SkeletonBar width="100%" height={114} radius={16} />
                  ) : (
                    <CashflowChart data={cashflowSeries} selectedIndex={safeCashflowIdx} />
                  )}

                  {cashflowSeries.length <= 12 ? (
                    <View style={styles.monthPills}>
                      {cashflowSeries.map((m, idx) => {
                        const active = idx === safeCashflowIdx;
                        return (
                          <Pressable
                            key={`${m.month}-${idx}`}
                            onPress={() => setSelectedCashflowIdx(idx)}
                            style={[
                              styles.monthPill,
                              active ? { backgroundColor: colors.bgElevated } : null,
                            ]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.monthPillText,
                                {
                                  color: active ? colors.textPrimary : colors.textMuted,
                                  fontSize: cashflowSeries.length > 8 ? 9.5 : 11,
                                },
                              ]}
                            >
                              {formatMonthAxisLabel(m.month, false)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
                      {cashflowSeries.map((m, idx) => {
                        const active = idx === safeCashflowIdx;
                        return (
                          <Pressable
                            key={`${m.month}-${idx}`}
                            onPress={() => setSelectedCashflowIdx(idx)}
                            style={[
                              styles.monthPillScroll,
                              active ? { backgroundColor: colors.bgElevated } : null,
                            ]}
                          >
                            <Text
                              style={[
                                styles.monthPillText,
                                { color: active ? colors.textPrimary : colors.textMuted },
                              ]}
                            >
                              {formatMonthAxisLabel(m.month, true)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}
                </View>
              ) : (
                <Text style={[styles.mutedText, { color: colors.textMuted }]}>No cashflow history yet.</Text>
              )
            ) : (
              <View style={{ gap: 18 }}>
                <CategoryDonut categories={data?.categories ?? []} />

                <View style={[styles.heatWrap, { borderTopColor: colors.divider }]}>
                  <View style={styles.heatHeader}>
                    <Text style={[styles.heatTitle, { color: colors.textMuted }]}>
                      Daily spending intensity
                    </Text>
                    {data?.acceleration?.previousWindowHasData ? (
                      <Text
                        style={[
                          styles.heatDelta,
                          {
                            color:
                              data.acceleration.direction === "increase"
                                ? colors.neg
                                : data.acceleration.direction === "decrease"
                                  ? colors.pos
                                  : colors.textMuted,
                          },
                        ]}
                      >
                        {data.acceleration.direction === "increase" ? "+" : data.acceleration.direction === "decrease" ? "-" : ""}
                        {Math.abs(Math.round(data.acceleration.accelerationPercent))}% vs prior 4w
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.heatWeekHeader}>
                    {WEEKDAY_HEADERS.map((wd, i) => (
                      <Text key={`${wd}-${i}`} style={[styles.heatWeekday, { color: colors.textMuted }]}>
                        {wd}
                      </Text>
                    ))}
                  </View>

                  <View style={{ gap: 5 }}>
                    {heatWeeks.map((week, wIdx) => (
                      <View key={`wk-${wIdx}`} style={styles.heatWeekRow}>
                        {week.map((cell, cIdx) => {
                          if (!cell) {
                            return <View key={`empty-${wIdx}-${cIdx}`} style={styles.heatCellSpacer} />;
                          }
                          const ratio = heatMax > 0 ? Math.min(1, cell.amount / heatMax) : 0;
                          const bg =
                            ratio === 0
                              ? colors.bgElevated
                              : colors.accent;
                          const opacity =
                            ratio === 0 ? 0.65 : ratio < 0.25 ? 0.28 : ratio < 0.5 ? 0.5 : ratio < 0.75 ? 0.75 : 1;
                          const selected = selectedHeatCell?.date === cell.date;
                          return (
                            <Pressable
                              key={cell.date}
                              onPress={() =>
                                setSelectedHeatCell((prev) => (prev?.date === cell.date ? null : cell))
                              }
                              style={[
                                styles.heatCell,
                                {
                                  backgroundColor: bg,
                                  opacity: selected ? 1 : opacity,
                                  borderWidth: selected ? 1.5 : 0,
                                  borderColor: colors.textPrimary,
                                },
                              ]}
                            />
                          );
                        })}
                      </View>
                    ))}
                  </View>
                  {selectedHeatCell ? (
                    <Pressable
                      onPress={() =>
                        router.push({
                          pathname: "/transactions",
                          params: {
                            dateRange: "custom",
                            dateFrom: selectedHeatCell.date,
                            dateTo: selectedHeatCell.date,
                          },
                        })
                      }
                      style={[styles.selectedCellBar, { backgroundColor: colors.bgElevated }]}
                    >
                      <Text style={[styles.selectedCellText, { color: colors.textPrimary }]}>
                        {formatOrdinalDayMonth(selectedHeatCell.date)} · {formatCurrencyAmount(selectedHeatCell.amount, currencyCode)}
                      </Text>
                      <Text style={[styles.selectedCellLink, { color: colors.accent }]}>View →</Text>
                    </Pressable>
                  ) : null}

                  <View style={styles.statsPair}>
                    <TonalSub style={styles.statBox}>
                      <Text style={[styles.statBoxLabel, { color: colors.textMuted }]}>Weekend share</Text>
                      <Text style={[styles.statBoxVal, { color: colors.textPrimary }]}>
                        {Math.round(data?.seasonality?.weekendShare ?? 0)}%
                      </Text>
                    </TonalSub>
                    <TonalSub style={styles.statBox}>
                      <Text style={[styles.statBoxLabel, { color: colors.textMuted }]}>Peak day</Text>
                      <Text style={[styles.statBoxVal, { color: colors.textPrimary }]} numberOfLines={1}>
                        {data?.seasonality?.peakWeekday?.day ?? "—"}
                      </Text>
                    </TonalSub>
                  </View>
                </View>
              </View>
            )}
            </MotionReveal>
          </TonalCard>
          </MotionReveal>

          {/* Insights Preview */}
          <MotionReveal delay={165}>
          <TonalCard style={styles.sectionCard}>
            <View style={styles.sectionHead}>
              <View style={styles.rowCenter}>
                <NoriMascot
                  size={46}
                  mood={topInsight?.message ? "happy" : "curious"}
                  showShadow={false}
                  label="Ask Nori about your insights"
                  onPress={openAdvisor}
                />
                <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Nori&apos;s Insights</Text>
              </View>
              <Pressable onPress={() => router.push("/insights")}>
                <Text style={[styles.linkText, { color: colors.accent }]}>
                  All ({data?.insights.length ?? 0})
                </Text>
              </Pressable>
            </View>
            <Text style={[styles.insightText, { color: colors.textSecondary }]} numberOfLines={4}>
              {topInsight?.message
                ? topInsight.message.replace(/[#*_`>]/g, "").trim()
                : "Tap All to generate personalized insights from your recent transactions."}
            </Text>
          </TonalCard>
          </MotionReveal>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 18 },
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: "Hanken Grotesk", fontSize: 13, fontWeight: "700" },
  errorCard: { padding: 14, borderRadius: 16 },
  errorText: { fontFamily: "Inter", fontSize: 12 },
  hero: { paddingTop: 6, gap: 6 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  labelMuted: { fontFamily: "Inter", fontSize: 12, fontWeight: "500" },
  surplusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  surplusText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  heroAmountRow: { flexDirection: "row", alignItems: "baseline", gap: 4, marginTop: 2 },
  heroPrefix: { fontFamily: "Inter", fontSize: 22, fontVariant: ["tabular-nums"] },
  heroDigits: { fontFamily: "Inter", fontSize: 38, fontWeight: "400", letterSpacing: -1, fontVariant: ["tabular-nums"] },
  heroMetaRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 },
  heroMeta: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  metricsCardOuter: { overflow: "hidden" },
  metricsRow: { flexDirection: "row", paddingVertical: 14, paddingHorizontal: 14 },
  forecastWrap: { borderTopWidth: StyleSheet.hairlineWidth },
  forecastStrip: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 9 },
  forecastLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  forecastRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  forecastLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  forecastBadge: { fontFamily: "Inter", fontSize: 9, fontWeight: "700", letterSpacing: 0.4 },
  forecastValue: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  forecastChevron: { fontSize: 9 },
  forecastDetail: { paddingHorizontal: 20, paddingBottom: 12, gap: 5 },
  forecastLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  forecastDetailLabel: { fontFamily: "Inter", fontSize: 11, flex: 1 },
  forecastDetailVal: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  forecastItemsBox: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6, marginTop: 2, gap: 3 },
  forecastHint: { fontFamily: "Inter", fontSize: 10, fontVariant: ["tabular-nums"] },
  metricCol: { flex: 1, paddingHorizontal: 6 },
  metricDivider: { borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: 12 },
  metricLabel: { fontFamily: "Inter", fontSize: 11 },
  metricValue: { fontFamily: "Inter", fontSize: 17, fontWeight: "600", marginTop: 3, fontVariant: ["tabular-nums"] },
  chipsRow: { paddingHorizontal: 20, gap: 8 },
  actionChip: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999 },
  actionChipText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  sectionCard: { padding: 18, gap: 14 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  sectionTitle: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  rowCenter: { flexDirection: "row", alignItems: "center", gap: 8 },
  linkText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  rangeRow: { flexDirection: "row", gap: 6 },
  rangePill: { flex: 1, paddingVertical: 6, borderRadius: 999, alignItems: "center" },
  rangePillText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  cfMonthTitle: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  cfSummary: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  cfDelta: { fontFamily: "Inter", fontSize: 19, fontWeight: "600", fontVariant: ["tabular-nums"] },
  cfMeta: { fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"], flex: 1 },
  monthPills: { flexDirection: "row", justifyContent: "space-between", gap: 2, marginTop: 4 },
  monthPill: { flex: 1, paddingVertical: 5, borderRadius: 999, alignItems: "center" },
  monthPillScroll: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, alignItems: "center" },
  monthPillText: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  donutRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  donutWrap: { width: 116, height: 116, alignItems: "center", justifyContent: "center" },
  donutCenter: { position: "absolute", alignItems: "center" },
  donutLabel: { fontFamily: "Inter", fontSize: 10 },
  donutTotal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", marginTop: 2, fontVariant: ["tabular-nums"] },
  donutLegend: { flex: 1, gap: 8 },
  legendRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  legendLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendName: { fontFamily: "Inter", fontSize: 12, flex: 1 },
  legendPct: { fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"] },
  heatWrap: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, gap: 10 },
  heatHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heatTitle: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  heatDelta: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  heatWeekHeader: { flexDirection: "row", gap: 5 },
  heatWeekday: { flex: 1, textAlign: "center", fontFamily: "Inter", fontSize: 10, fontWeight: "600" },
  heatWeekRow: { flexDirection: "row", gap: 5 },
  heatCell: { flex: 1, aspectRatio: 1, borderRadius: 6 },
  heatCellSpacer: { flex: 1, aspectRatio: 1 },
  selectedCellBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  selectedCellText: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  selectedCellLink: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  statsPair: { flexDirection: "row", gap: 8 },
  statBox: { flex: 1, padding: 12, gap: 2 },
  statBoxLabel: { fontFamily: "Inter", fontSize: 10 },
  statBoxVal: { fontFamily: "Inter", fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  insightText: { fontFamily: "Inter", fontSize: 13, lineHeight: 20 },
  mutedText: { fontFamily: "Inter", fontSize: 12 },
});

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
import { apiUrl } from "../../lib/apiBaseUrl";
import { formatCurrencyAmount, useCurrency } from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import {
  BottomSheet,
  EmptyStateCard,
  TonalCard,
  TonalSub,
  formatCompactINR,
  useToast,
} from "../ui/NorthPrimitives";
import { IposSkeleton } from "../ui/NorthSkeletons";

type IpoItem = {
  symbol: string;
  companyName: string;
  exchange?: string;
  issueType?: string;
  priceFloor?: number;
  priceCap?: number;
  lotSize?: number;
  minInvestment?: number;
  totalSub?: number;
  qibSub?: number;
  niiSub?: number;
  bNiiSub?: number | null;
  sNiiSub?: number | null;
  qibMfSharePct?: number | null;
  retailSub?: number;
  freshIssuePct?: number | null;
  hasAnchor?: boolean | null;
  anchorSizeCr?: number | null;
  actionTiming?: string;
  dataConfidence?: string;
  coveragePct?: number;
  isHighRiskSme?: boolean;
  verdict?: string;
  aiThesis?: string;
  summaryThesis?: string;
  score?: { totalScore?: number; hurdleApplied?: number } | number;
};

type IpoApplication = {
  id: string;
  symbol: string;
  lotsApplied: number;
  bidPrice: number;
  totalAmountBlocked: number;
  upiIdUsed?: string | null;
  status: string;
  ipo?: { companyName?: string; listingGainPct?: number | null };
};

type IpoRun = {
  marketRegime?: string;
  bestIpoVerdict?: string | null;
  bestPick?: IpoItem | null;
  openIpos?: IpoItem[];
  upcomingIpos?: IpoItem[];
  personalBudget?: { deployableBudget?: number; canAffordOneLot?: boolean };
};

async function safeJson(url: string, options?: RequestInit) {
  const res = await fetch(url, options);
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new Error("Network response error.");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function getScore(score?: { totalScore?: number } | number): number {
  if (typeof score === "number") return Math.round(score);
  return Math.round(score?.totalScore ?? 0);
}

export function IposTab({ initialSub }: { initialSub?: "open" | "upcoming" | "applied" } = {}) {
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const { showToast } = useToast();
  const { showError, showSuccess } = useAlert();

  const [sub, setSub] = useState<"open" | "upcoming" | "applied">(initialSub ?? "open");
  const [prevInitialSub, setPrevInitialSub] = useState(initialSub);
  if (initialSub !== prevInitialSub) {
    setPrevInitialSub(initialSub);
    if (initialSub) setSub(initialSub);
  }
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [run, setRun] = useState<IpoRun | null>(null);
  const [applications, setApplications] = useState<IpoApplication[]>([]);

  const [trackTarget, setTrackTarget] = useState<IpoItem | null>(null);
  const [lots, setLots] = useState("1");
  const [upiId, setUpiId] = useState("");

  const load = useCallback(async () => {
    try {
      const [recRes, appRes] = await Promise.all([
        safeJson(apiUrl("/api/ipo-intelligence/recommendations")),
        safeJson(apiUrl("/api/ipo-intelligence/apply")),
      ]);
      if (recRes.ok) setRun(recRes.run ?? null);
      if (appRes.ok) setApplications(Array.isArray(appRes.applications) ? appRes.applications : []);
    } catch (e) {
      console.warn("IPO fetch notice:", e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const handleRefreshPipeline = async () => {
    setBusy(true);
    try {
      const res = await safeJson(apiUrl("/api/ipo-intelligence/run"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceRerun: true }),
      });
      if (res?.isSessionLocked) {
        showSuccess("Session Locked", res.message || "Today's IPO recommendations are locked.");
      } else {
        showToast("IPO demand & institutional data refreshed", "success");
      }
      void load();
    } catch (e) {
      showError("Pipeline Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!trackTarget) return;
    const lotCount = Math.max(1, parseInt(lots, 10) || 1);
    setBusy(true);
    try {
      await safeJson(apiUrl("/api/ipo-intelligence/apply"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: trackTarget.symbol,
          lotsApplied: lotCount,
          upiIdUsed: upiId.trim(),
        }),
      });
      setTrackTarget(null);
      setLots("1");
      setUpiId("");
      showToast(`Tracked ${trackTarget.companyName}`, "success");
      void load();
    } catch (e) {
      showError("Application Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const bestPick = run?.bestPick ?? null;
  const openIpos = run?.openIpos ?? [];
  const upcomingIpos = run?.upcomingIpos ?? [];
  const appliedSymbols = new Set(applications.map((a) => a.symbol));
  const deployable = typeof run?.personalBudget?.deployableBudget === "number" ? run.personalBudget.deployableBudget : null;
  const blockedPreview = trackTarget
    ? (trackTarget.minInvestment ?? (trackTarget.priceCap ?? 0) * (trackTarget.lotSize ?? 1)) *
      Math.max(1, parseInt(lots, 10) || 1)
    : 0;

  if (loading && !run) {
    return <IposSkeleton />;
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
        {/* Budget & Regime Stats */}
        {run?.personalBudget ? (
          <View style={styles.statsRow}>
            <TonalSub style={styles.statBox}>
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>Safe Budget</Text>
              <Text
                style={[
                  styles.statVal,
                  { color: run.personalBudget.canAffordOneLot ? colors.pos : colors.warn },
                ]}
              >
                {deployable !== null ? formatCompactINR(deployable, currencyCode) : "—"}
              </Text>
            </TonalSub>
            <TonalSub style={styles.statBox}>
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>Regime</Text>
              <Text style={[styles.statVal, { color: colors.accent }]} numberOfLines={1}>
                {run.marketRegime || "—"}
              </Text>
            </TonalSub>
            <TonalSub style={styles.statBox}>
              <Text style={[styles.statLabel, { color: colors.textMuted }]}>Open</Text>
              <Text style={[styles.statVal, { color: colors.textPrimary }]}>{openIpos.length}</Text>
            </TonalSub>
          </View>
        ) : null}

        {/* Best Pick Hero */}
        {sub === "open" && bestPick ? (
          <TonalCard style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={[styles.badge, { backgroundColor: colors.posSoft }]}>
                <Text style={[styles.badgeText, { color: colors.pos }]}>
                  Top Pick · {getScore(bestPick.score)}/100
                </Text>
              </View>
              <Text style={[styles.gmpText, { color: colors.pos }]}>
                {typeof bestPick.qibSub === "number" ? `QIB ${bestPick.qibSub.toFixed(1)}x` : "QIB —"}
              </Text>
            </View>
            <Text style={[styles.heroTitle, { color: colors.textPrimary }]}>{bestPick.companyName}</Text>
            <Text style={[styles.heroSub, { color: colors.textMuted }]}>
              {bestPick.symbol} · {bestPick.exchange || "NSE"} · {bestPick.issueType || "MAINBOARD"}
            </Text>
            {bestPick.aiThesis || bestPick.summaryThesis ? (
              <Text style={[styles.thesis, { color: colors.textSecondary }]}>
                {bestPick.aiThesis || bestPick.summaryThesis}
              </Text>
            ) : null}
            <View style={[styles.heroFoot, { borderTopColor: colors.divider }]}>
              <Text style={[styles.heroMeta, { color: colors.textMuted }]}>
                ₹{bestPick.priceFloor ?? bestPick.priceCap}–₹{bestPick.priceCap} · {bestPick.lotSize} sh
              </Text>
              <Text style={[styles.heroMeta, { color: colors.textPrimary, fontWeight: "600" }]}>
                {typeof bestPick.totalSub === "number" ? `Sub ${bestPick.totalSub.toFixed(1)}x` : "Sub —"}
              </Text>
            </View>
          </TonalCard>
        ) : sub === "open" && openIpos.length > 0 ? (
          <TonalCard style={styles.heroCard}>
            <Text style={[styles.heroTitle, { color: run?.bestIpoVerdict === "WAIT_FOR_DAY_3" ? colors.accent : colors.warn }]}>
              {run?.bestIpoVerdict === "WAIT_FOR_DAY_3" ? "Wait for Day 3 QIB Bids" : "Avoid All Open IPOs Today"}
            </Text>
            <Text style={[styles.thesis, { color: colors.textSecondary }]}>
              {run?.bestIpoVerdict === "WAIT_FOR_DAY_3"
                ? "Most institutional (QIB) bids arrive on the final day after 2:00 PM IST. Waiting costs no lottery upside and lowers discount risk."
                : `No open IPO meets the ${openIpos[0]?.score && typeof openIpos[0].score !== "number" ? (openIpos[0].score.hurdleApplied ?? 65) : 65}/100 threshold under ${run?.marketRegime || "current"} regime.`}
            </Text>
          </TonalCard>
        ) : null}

        <View style={styles.toolbar}>
          <View style={styles.tabsRow}>
            {(["open", "upcoming", "applied"] as const).map((t) => {
              const active = sub === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => setSub(t)}
                  style={[
                    styles.tabPill,
                    { backgroundColor: active ? colors.accentContainer : colors.bgSurface },
                  ]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      { color: active ? colors.accentContainerText : colors.textSecondary },
                    ]}
                  >
                    {t === "applied" ? `Applied (${applications.length})` : t.charAt(0).toUpperCase() + t.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            disabled={busy}
            onPress={() => void handleRefreshPipeline()}
            style={[styles.refreshBtn, { backgroundColor: colors.bgSurface }]}
          >
            <Text style={[styles.refreshText, { color: colors.accent }]}>Refresh</Text>
          </Pressable>
        </View>

        {sub === "applied" ? (
          applications.length === 0 ? (
            <EmptyStateCard icon="layers" message="No IPO applications tracked yet." />
          ) : (
            <View style={{ gap: 10 }}>
              {applications.map((app) => (
                <TonalCard key={app.id} style={styles.ipoCard}>
                  <View style={styles.ipoTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.ipoName, { color: colors.textPrimary }]}>
                        {app.ipo?.companyName || app.symbol}
                      </Text>
                      <Text style={[styles.ipoMeta, { color: colors.textMuted }]}>
                        {app.lotsApplied} lot{app.lotsApplied === 1 ? "" : "s"} ·{" "}
                        {formatCurrencyAmount(app.totalAmountBlocked, currencyCode)}
                        {app.upiIdUsed ? ` · ${app.upiIdUsed}` : ""}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: colors.bgElevated }]}>
                      <Text style={[styles.badgeText, { color: colors.accent }]}>{app.status}</Text>
                    </View>
                  </View>
                </TonalCard>
              ))}
            </View>
          )
        ) : (
          (() => {
            const list = sub === "open" ? openIpos : upcomingIpos;
            if (list.length === 0) {
              return (
                <EmptyStateCard
                  icon="layers"
                  message={`No ${sub} IPOs right now.`}
                  actionLabel="Refresh"
                  onAction={() => void handleRefreshPipeline()}
                />
              );
            }
            return (
              <View style={{ gap: 12 }}>
                {list.map((ipo) => {
                  const applied = appliedSymbols.has(ipo.symbol);
                  const band =
                    ipo.priceFloor && ipo.priceCap
                      ? `₹${ipo.priceFloor}–₹${ipo.priceCap}`
                      : `₹${ipo.priceCap ?? 0}`;
                  const minAmt = ipo.minInvestment ?? (ipo.priceCap ?? 0) * (ipo.lotSize ?? 1);
                  return (
                    <TonalCard key={ipo.symbol} style={styles.ipoCard}>
                      <View style={styles.ipoTop}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[styles.ipoName, { color: colors.textPrimary }]} numberOfLines={1}>
                            {ipo.companyName}
                          </Text>
                          <Text style={[styles.ipoMeta, { color: colors.textMuted }]}>
                            {ipo.issueType || "MAINBOARD"} · {band} · Min {formatCurrencyAmount(minAmt, currencyCode)}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.gmpText,
                            {
                              color:
                                typeof ipo.qibSub !== "number"
                                  ? colors.textMuted
                                  : ipo.qibSub >= 5
                                    ? colors.pos
                                    : ipo.qibSub < 1.5 && ipo.actionTiming !== "WAIT_FOR_DAY_3"
                                      ? colors.neg
                                      : colors.textSecondary,
                            },
                          ]}
                        >
                          {typeof ipo.qibSub === "number" ? `QIB ${ipo.qibSub.toFixed(1)}x` : "QIB —"}
                        </Text>
                      </View>

                      <View style={[styles.metricsRow, { borderTopColor: colors.divider }]}>
                        <TonalSub style={styles.metricChip}>
                          <Text style={[styles.mcLabel, { color: colors.textMuted }]}>Sub</Text>
                          <Text style={[styles.mcVal, { color: colors.textPrimary }]}>
                            {typeof ipo.totalSub === "number" ? `${ipo.totalSub.toFixed(1)}x` : "—"}
                          </Text>
                        </TonalSub>
                        <TonalSub style={styles.metricChip}>
                          <Text style={[styles.mcLabel, { color: colors.textMuted }]}>Score</Text>
                          <Text style={[styles.mcVal, { color: colors.accent }]}>
                            {getScore(ipo.score)}/100
                          </Text>
                        </TonalSub>
                      </View>
                      {ipo.actionTiming === "WAIT_FOR_DAY_3" || ipo.freshIssuePct != null || ipo.hasAnchor || ipo.isHighRiskSme || ipo.dataConfidence === "MEDIUM" ? (
                        <Text style={[styles.ipoMeta, { color: colors.textMuted }]}>
                          {[
                            ipo.actionTiming === "WAIT_FOR_DAY_3" ? "Preliminary · Wait Day 3" : null,
                            ipo.freshIssuePct != null ? `${Math.round(ipo.freshIssuePct)}% Fresh` : null,
                            ipo.hasAnchor ? "Anchor" : null,
                            ipo.isHighRiskSme ? "SME High Risk" : null,
                            ipo.dataConfidence && ipo.dataConfidence !== "HIGH" ? "Valuation pending" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      ) : null}

                      <View style={styles.ipoFoot}>
                        <View style={[styles.verdictPill, { backgroundColor: colors.bgElevated }]}>
                          <Text style={[styles.verdictText, { color: colors.textSecondary }]}>
                            {(ipo.verdict || "REVIEW").replace(/_/g, " ")}
                          </Text>
                        </View>
                        {applied ? (
                          <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                            ✓ Tracked
                          </Text>
                        ) : sub === "open" ? (
                          <Pressable
                            onPress={() => {
                              setTrackTarget(ipo);
                              setLots("1");
                            }}
                            style={[styles.trackBtn, { backgroundColor: colors.ctaBg }]}
                          >
                            <Text style={[styles.trackBtnText, { color: colors.ctaText }]}>Track</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </TonalCard>
                  );
                })}
              </View>
            );
          })()
        )}
      </ScrollView>

      <BottomSheet
        visible={Boolean(trackTarget)}
        title={trackTarget ? `Track · ${trackTarget.companyName}` : ""}
        subtitle={trackTarget ? `Cut-off ₹${trackTarget.priceCap ?? 0} · ${trackTarget.lotSize ?? 1} shares/lot` : undefined}
        onClose={() => setTrackTarget(null)}
      >
        <View style={{ gap: 12 }}>
          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Number of Lots</Text>
            <TextInput
              value={lots}
              onChangeText={setLots}
              keyboardType="number-pad"
              placeholder="1"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>UPI ID</Text>
            <TextInput
              value={upiId}
              onChangeText={setUpiId}
              placeholder="name@okhdfcbank"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>
          <TonalSub style={{ padding: 12, gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12 }}>Blocked capital</Text>
              <Text
                style={{
                  color: deployable !== null && deployable > 0 && blockedPreview > deployable ? colors.warn : colors.textPrimary,
                  fontFamily: "Inter",
                  fontSize: 12,
                  fontWeight: "600",
                  fontVariant: ["tabular-nums"],
                }}
              >
                {formatCurrencyAmount(blockedPreview, currencyCode)}
              </Text>
            </View>
            {deployable !== null && deployable > 0 && blockedPreview > deployable ? (
              <Text style={{ color: colors.warn, fontFamily: "Inter", fontSize: 11 }}>
                Exceeds safe budget ({formatCurrencyAmount(deployable, currencyCode)}).
              </Text>
            ) : null}
          </TonalSub>
          <Pressable
            disabled={busy}
            onPress={() => void handleApply()}
            style={[styles.submitBtn, { backgroundColor: colors.ctaBg }]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.submitBtnText, { color: colors.ctaText }]}>Save Application</Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  content: { paddingBottom: 120, gap: 14 },
  statsRow: { flexDirection: "row", gap: 8 },
  statBox: { flex: 1, padding: 12, gap: 2 },
  statLabel: { fontFamily: "Inter", fontSize: 10 },
  statVal: { fontFamily: "Inter", fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  heroCard: { padding: 18, gap: 8 },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  gmpText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  heroTitle: { fontFamily: "Hanken Grotesk", fontSize: 17, fontWeight: "600" },
  heroSub: { fontFamily: "Inter", fontSize: 11 },
  thesis: { fontFamily: "Inter", fontSize: 12, lineHeight: 18 },
  heroFoot: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, flexDirection: "row", justifyContent: "space-between" },
  heroMeta: { fontFamily: "Inter", fontSize: 12, fontVariant: ["tabular-nums"] },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  tabsRow: { flexDirection: "row", gap: 6, flexShrink: 1 },
  tabPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  tabText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  refreshBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  refreshText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  ipoCard: { padding: 16, gap: 10 },
  ipoTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  ipoName: { fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" },
  ipoMeta: { fontFamily: "Inter", fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
  metricsRow: { flexDirection: "row", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  metricChip: { flex: 1, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8 },
  mcLabel: { fontFamily: "Inter", fontSize: 11 },
  mcVal: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  ipoFoot: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  verdictPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  verdictText: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  trackBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999 },
  trackBtnText: { fontFamily: "Inter", fontSize: 12, fontWeight: "700" },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  input: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 14 },
  submitBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  submitBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
});

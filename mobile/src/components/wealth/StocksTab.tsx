import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { apiUrl } from "../../lib/apiBaseUrl";
import { useLiveStockQuotes } from "../../hooks/useLiveStockQuotes";
import { LiveMarketBadge, LiveStockTicker } from "../LiveStockTicker";
import { formatCurrencyAmount, useCurrency } from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import {
  BottomSheet,
  EmptyStateCard,
  MotionReveal,
  SegmentedTabs,
  TonalCard,
  TonalSub,
  useToast,
} from "../ui/NorthPrimitives";
import { StocksSkeleton } from "../ui/NorthSkeletons";
import { PaperPanel } from "./PaperPanel";

function calculateStockCharges(tradeValue: number) {
  if (!tradeValue || tradeValue <= 0) {
    return { brokerage: 0, stt: 0, stampDuty: 0, exchangeCharges: 0, sebiCharges: 0, gst: 0, totalCharges: 0 };
  }
  const brokerage = Math.max(5, Math.min(20, tradeValue * 0.001));
  const stt = tradeValue * 0.001;
  const stampDuty = tradeValue * 0.00015;
  const exchangeCharges = tradeValue * 0.0000297;
  const sebiCharges = tradeValue * 0.000001;
  const gst = 0.18 * (brokerage + exchangeCharges + sebiCharges);
  const total = brokerage + stt + stampDuty + exchangeCharges + sebiCharges + gst;
  return {
    brokerage: Math.round(brokerage * 100) / 100,
    stt: Math.round(stt * 100) / 100,
    stampDuty: Math.round(stampDuty * 100) / 100,
    exchangeCharges: Math.round(exchangeCharges * 100) / 100,
    sebiCharges: Math.round(sebiCharges * 100) / 100,
    gst: Math.round(gst * 100) / 100,
    totalCharges: Math.round(total * 100) / 100,
  };
}

function formatConstraint(raw?: string | null): string {
  if (!raw) return "Optimal Sizing";
  const map: Record<string, string> = {
    cycle_stock_credit_limit: "Sized from cycle stock credit",
    slot_tranche_allocated: "Sized by open position slot capacity",
    market_regime_moderated: "Moderated by market regime",
    drawdown_throttle_active: "Scaled down by drawdown throttle",
    max_positions_reached: "Max open positions (5/5) reached",
    cycle_budget_exhausted: "Cycle stock credit exhausted",
    cash_capacity_limit: "Sized by liquid cash",
    exposure_cap_limit: "Portfolio exposure limit",
    zero_deployable_cash: "Zero unallocated cash",
    phase_blocked_crisis: "Paused: Crisis mode",
    regime_blocked_bearish: "Paused: Bearish regime",
    regime_blocked_high_volatility: "Paused: High volatility",
    drawdown_halt_triggered: "Paused: 5% drawdown circuit breaker",
  };
  return map[raw] ?? raw.replace(/_/g, " ");
}

type StockRec = {
  id?: string;
  symbol: string;
  exchange?: string;
  type: "BUY" | "HOLD" | "SELL";
  status?: string;
  entryPrice?: number;
  latestPrice?: number;
  targetPrice?: number;
  stopLoss?: number;
  quantity?: number;
  sellQuantity?: number;
  heldQuantity?: number;
  score?: number | { totalScore?: number };
  thesis?: string;
  rationale?: string;
  strategy?: string;
};

type CapitalInfo = {
  eligibleNewPurchaseBudget?: number;
  remainingCycleStockBalance?: number;
  cycleStockTradingPool?: number;
  deployedCapital?: number;
  maxPermittedExposure?: number;
  verifiedLiquidCash?: number;
  brokerBalance?: number;
  phaseMaxPct?: number;
  financialPhase?: string;
  status?: string;
  statusReason?: string;
  bindingConstraint?: string;
};

type RiskInfo = {
  drawdownPct?: number;
  drawdownStatus?: string;
  directEquityExposurePct?: number;
  openPositionCount?: number;
  cashPct?: number;
};

async function safeJson(url: string, options?: RequestInit) {
  const res = await fetch(url, options);
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new Error("Network response error.");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

export function StocksTab({ initialSub }: { initialSub?: "recs" | "risk" | "paper" } = {}) {
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const { showToast } = useToast();
  const { showError, showSuccess } = useAlert();

  const [sub, setSub] = useState<"recs" | "risk" | "paper">(initialSub ?? "recs");
  const [prevInitialSub, setPrevInitialSub] = useState(initialSub);
  if (initialSub !== prevInitialSub) {
    setPrevInitialSub(initialSub);
    if (initialSub) setSub(initialSub);
  }
  const [paperRefresh, setPaperRefresh] = useState(0);
  const stocksPan = useMemo(() => {
    const order: Array<"recs" | "risk" | "paper"> = ["recs", "risk", "paper"];
    const idx = order.indexOf(sub);
    return PanResponder.create({
      // Capture only non-edge horizontal drags so vertical scrolling and parent Wealth paging stay natural.
      onMoveShouldSetPanResponderCapture: (_, g) => {
        if (Math.abs(g.dx) < 12 || Math.abs(g.dx) < Math.abs(g.dy) * 1.5) return false;
        return (idx < order.length - 1 && g.dx < 0) || (idx > 0 && g.dx > 0);
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, g) => {
        if (idx < order.length - 1 && g.dx < -45) setSub(order[idx + 1]);
        else if (idx > 0 && g.dx > 45) setSub(order[idx - 1]);
      },
    });
  }, [sub]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [recs, setRecs] = useState<StockRec[]>([]);
  const [marketRegime, setMarketRegime] = useState<string | null>(null);
  const [capital, setCapital] = useState<CapitalInfo | null>(null);
  const [risk, setRisk] = useState<RiskInfo | null>(null);

  // Confirm Buy / Sell modal state
  const [tradeModal, setTradeModal] = useState<{ mode: "BUY" | "SELL"; item: StockRec } | null>(null);
  const [execPrice, setExecPrice] = useState("");
  const [execQty, setExecQty] = useState("");
  const [execCharges, setExecCharges] = useState("");

  const symbols = useMemo(() => recs.map((r) => r.symbol).filter(Boolean), [recs]);
  const { getQuote, marketStatus } = useLiveStockQuotes(symbols);

  const load = useCallback(async () => {
    try {
      const [recRes, capRes] = await Promise.all([
        safeJson(apiUrl("/api/stock-intelligence/recommendations")),
        safeJson(apiUrl("/api/stock-intelligence/capital")),
      ]);
      if (recRes.ok) {
        const rawRecs = recRes.run?.recommendations;
        setRecs(Array.isArray(rawRecs) ? rawRecs : []);
        if (recRes.run?.marketRegime) setMarketRegime(recRes.run.marketRegime);
      }
      if (capRes.ok) {
        setCapital(capRes.capitalAllocation ?? null);
        setRisk(capRes.riskSnapshot ?? null);
        if (capRes.marketRegime) setMarketRegime(capRes.marketRegime);
      }
    } catch (e) {
      console.warn("Stock fetch error:", e);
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

  const handleSyncData = async () => {
    setBusy(true);
    try {
      await safeJson(apiUrl("/api/stock-intelligence/sync-data"), { method: "POST" });
      showToast("Market candles synced", "success");
      void load();
    } catch (e) {
      showError("Sync Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunPipeline = async () => {
    setBusy(true);
    try {
      const res = await safeJson(apiUrl("/api/stock-intelligence/run"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceRerun: true }),
      });
      if (res?.isSessionLocked) {
        showSuccess("Session Locked", res.message || "Daily plan is locked after executed trades.");
      } else {
        showToast("Signals refreshed", "success");
      }
      void load();
    } catch (e) {
      showError("Pipeline Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openTradeSheet = (mode: "BUY" | "SELL", item: StockRec) => {
    const livePrice = getQuote(item.symbol)?.price ?? item.entryPrice ?? item.latestPrice ?? 0;
    const qty = mode === "BUY" ? (item.quantity || 1) : (item.sellQuantity || item.heldQuantity || 1);
    const val = livePrice * qty;
    const autoCharges =
      mode === "BUY"
        ? calculateStockCharges(val).totalCharges
        : val > 0
          ? Number((calculateStockCharges(val).totalCharges + 15.93).toFixed(2))
          : 0;
    setExecPrice(livePrice ? String(livePrice) : "");
    setExecQty(String(qty));
    setExecCharges(String(autoCharges));
    setTradeModal({ mode, item });
  };

  const handleConfirmTrade = async () => {
    if (!tradeModal) return;
    const price = parseFloat(execPrice);
    const qty = parseInt(execQty, 10);
    const val = (price || 0) * (qty || 0);
    const fallbackCharges =
      tradeModal.mode === "BUY"
        ? calculateStockCharges(val).totalCharges
        : Number((calculateStockCharges(val).totalCharges + 15.93).toFixed(2));
    const brokerage = execCharges.trim() !== "" ? (parseFloat(execCharges) || 0) : fallbackCharges;

    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) {
      showError("Invalid Input", "Enter a valid executed price and quantity.");
      return;
    }

    setBusy(true);
    try {
      const endpoint =
        tradeModal.mode === "BUY"
          ? "/api/stock-intelligence/recommendations/invest"
          : "/api/stock-intelligence/recommendations/sell";
      await safeJson(apiUrl(endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: tradeModal.item.id,
          symbol: tradeModal.item.symbol,
          executedPrice: price,
          quantity: qty,
          brokerage,
        }),
      });
      setTradeModal(null);
      showToast(`${tradeModal.item.symbol} ${tradeModal.mode} recorded`, "success");
      void load();
    } catch (e) {
      showError("Trade Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePaperBuy = async (item: StockRec) => {
    const qty = Math.max(1, Math.floor(item.quantity ?? 1));
    const entryPrice = item.latestPrice ?? item.entryPrice ?? 0;
    const stopLoss = item.stopLoss ?? Number((entryPrice * 0.95).toFixed(2));
    if (entryPrice <= 0) {
      showError("Paper Buy", "No valid entry price available for this signal.");
      return;
    }
    setBusy(true);
    try {
      await safeJson(apiUrl("/api/stock-intelligence/paper"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BUY",
          symbol: item.symbol,
          exchange: item.exchange || "NSE",
          strategy: item.strategy || "TREND_PULLBACK",
          quantity: qty,
          entryPrice,
          stopLoss,
          targetPrice: item.targetPrice ?? null,
        }),
      });
      setPaperRefresh((n) => n + 1);
      showToast(`Paper BUY · ${item.symbol} (${qty} sh)`, "success");
    } catch (e) {
      showError("Paper Buy Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const tradeVal = (parseFloat(execPrice) || 0) * (parseInt(execQty, 10) || 0);
  const chargeBreakdown = calculateStockCharges(tradeVal);

  if (loading && recs.length === 0 && !capital) {
    return <StocksSkeleton />;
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
        <View style={{ gap: 10 }}>
          <View style={styles.toolbar}>
            <View style={styles.toolbarLeft}>
              <LiveMarketBadge isOpen={marketStatus?.isOpen} session={marketStatus?.session} />
              <Pressable
                disabled={busy}
                onPress={() => void handleSyncData()}
                style={[styles.miniBtn, { backgroundColor: colors.bgSurface }]}
              >
                <Text style={[styles.miniBtnText, { color: colors.accent }]}>Sync</Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() => void handleRunPipeline()}
                style={[styles.miniBtn, { backgroundColor: colors.bgSurface }]}
              >
                <Text style={[styles.miniBtnText, { color: colors.textPrimary }]}>Run</Text>
              </Pressable>
            </View>
          </View>
          <SegmentedTabs
            compact
            value={sub}
            onChange={setSub}
            tabs={[
              { id: "recs", label: "Signals" },
              { id: "risk", label: "Capital" },
              { id: "paper", label: "Paper" },
            ]}
          />
        </View>

        <View {...stocksPan.panHandlers} style={{ flex: 1 }}>
          <MotionReveal key={sub} offsetY={6}>
            {sub === "paper" ? (
              <PaperPanel refreshSignal={paperRefresh} />
            ) : sub === "recs" ? (
          recs.length === 0 ? (
            <EmptyStateCard
              icon="activity"
              message="No swing signals generated for today yet."
              actionLabel="Run Pipeline"
              onAction={() => void handleRunPipeline()}
            />
          ) : (
            <View style={{ gap: 12 }}>
              {recs.map((s, idx) => {
                const badgeBg =
                  s.type === "BUY" ? colors.posSoft : s.type === "SELL" ? colors.negSoft : colors.warnSoft;
                const badgeFg =
                  s.type === "BUY" ? colors.pos : s.type === "SELL" ? colors.neg : colors.warn;
                const scoreVal = typeof s.score === "number" ? s.score : s.score?.totalScore;
                const qtyVal = s.type === "SELL" ? (s.sellQuantity ?? s.heldQuantity ?? s.quantity) : s.quantity;
                const isExecuted = s.status === "INVESTED";

                return (
                  <TonalCard key={s.id ?? `${s.symbol}-${idx}`} style={styles.recCard}>
                    <View style={styles.recTop}>
                      <View style={{ flex: 1 }}>
                        <View style={styles.symRow}>
                          <Text style={[styles.symText, { color: colors.textPrimary }]}>{s.symbol}</Text>
                          <View style={[styles.typeBadge, { backgroundColor: badgeBg }]}>
                            <Text style={[styles.typeText, { color: badgeFg }]}>{s.type}</Text>
                          </View>
                          {isExecuted ? (
                            <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 11, fontWeight: "600" }}>
                              ✓ Done
                            </Text>
                          ) : null}
                        </View>
                        <Text style={[styles.recMeta, { color: colors.textMuted }]}>
                          {scoreVal !== undefined ? `Score ${Math.round(scoreVal)} · ` : ""}
                          {qtyVal ? `${qtyVal} shares` : ""}
                          {s.strategy ? ` · ${s.strategy.replace(/_/g, " ")}` : ""}
                        </Text>
                      </View>
                      <LiveStockTicker quote={getQuote(s.symbol)} fallbackPrice={s.entryPrice ?? s.latestPrice} size="sm" />
                    </View>

                    <View style={[styles.priceGrid, { borderTopColor: colors.divider }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.pgLabel, { color: colors.textMuted }]}>Entry</Text>
                        <Text style={[styles.pgVal, { color: colors.textPrimary }]}>
                          {s.entryPrice ? `₹${s.entryPrice.toFixed(1)}` : "—"}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.pgLabel, { color: colors.textMuted }]}>Target</Text>
                        <Text style={[styles.pgVal, { color: colors.pos }]}>
                          {s.targetPrice ? `₹${s.targetPrice.toFixed(1)}` : "—"}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.pgLabel, { color: colors.textMuted }]}>Stop</Text>
                        <Text style={[styles.pgVal, { color: colors.neg }]}>
                          {s.stopLoss ? `₹${s.stopLoss.toFixed(1)}` : "—"}
                        </Text>
                      </View>
                    </View>

                    {s.thesis || s.rationale ? (
                      <Text style={[styles.thesis, { color: colors.textSecondary }]}>
                        {s.thesis || s.rationale}
                      </Text>
                    ) : null}

                    {s.type !== "HOLD" && !isExecuted ? (
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <Pressable
                          onPress={() => openTradeSheet(s.type as "BUY" | "SELL", s)}
                          style={[styles.tradeBtn, { backgroundColor: colors.ctaBg, flex: 1 }]}
                        >
                          <Text style={[styles.tradeBtnText, { color: colors.ctaText }]}>
                            Record {s.type}
                          </Text>
                        </Pressable>
                        {s.type === "BUY" ? (
                          <Pressable
                            disabled={busy}
                            onPress={() => void handlePaperBuy(s)}
                            style={[styles.tradeBtn, { backgroundColor: colors.bgElevated, paddingHorizontal: 16 }]}
                          >
                            <Text style={[styles.tradeBtnText, { color: colors.accent }]}>Paper</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                  </TonalCard>
                );
              })}
            </View>
          )
        ) : (
          <TonalCard style={styles.capCard}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Market regime</Text>
              <Text style={[styles.kvVal, { color: colors.accent }]}>{marketRegime || "—"}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Deployable budget</Text>
              <Text style={[styles.kvVal, { color: colors.pos }]}>
                {typeof capital?.eligibleNewPurchaseBudget === "number"
                  ? formatCurrencyAmount(capital.eligibleNewPurchaseBudget, currencyCode)
                  : "—"}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Cycle stock credit left</Text>
              <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                {typeof capital?.remainingCycleStockBalance === "number"
                  ? formatCurrencyAmount(capital.remainingCycleStockBalance, currencyCode)
                  : "—"}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Cycle stock pool</Text>
              <Text style={[styles.kvVal, { color: colors.textSecondary }]}>
                {typeof capital?.cycleStockTradingPool === "number"
                  ? formatCurrencyAmount(capital.cycleStockTradingPool, currencyCode)
                  : "—"}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Deployed capital</Text>
              <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                {typeof capital?.deployedCapital === "number"
                  ? formatCurrencyAmount(capital.deployedCapital, currencyCode)
                  : "—"}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Max permitted exposure</Text>
              <Text style={[styles.kvVal, { color: colors.textSecondary }]}>
                {typeof capital?.maxPermittedExposure === "number"
                  ? formatCurrencyAmount(capital.maxPermittedExposure, currencyCode)
                  : "—"}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Broker balance</Text>
              <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                {typeof capital?.brokerBalance === "number"
                  ? formatCurrencyAmount(capital.brokerBalance, currencyCode)
                  : "—"}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Financial phase</Text>
              <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                {capital?.financialPhase ? capital.financialPhase.replace(/_/g, " ") : "—"}
              </Text>
            </View>
            <TonalSub style={styles.constraintBox}>
              <Text style={[styles.constraintLabel, { color: colors.textMuted }]}>
                Binding constraint
              </Text>
              <Text style={[styles.constraintVal, { color: colors.warn }]}>
                {capital?.bindingConstraint ? formatConstraint(capital.bindingConstraint) : "—"}
              </Text>
              {capital?.statusReason && capital.status !== "ACTIVE" ? (
                <Text style={[styles.constraintReason, { color: colors.textSecondary }]}>
                  {capital.statusReason}
                </Text>
              ) : null}
            </TonalSub>
            {risk ? (
              <>
                <View style={[styles.div, { borderTopColor: colors.divider }]} />
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.textMuted }]}>Drawdown</Text>
                  <Text style={[styles.kvVal, { color: risk.drawdownStatus === "NORMAL" ? colors.pos : colors.neg }]}>
                    {typeof risk.drawdownPct === "number"
                      ? `${risk.drawdownPct.toFixed(2)}%${risk.drawdownStatus ? ` (${risk.drawdownStatus})` : ""}`
                      : "—"}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.textMuted }]}>Direct equity exposure</Text>
                  <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                    {typeof risk.directEquityExposurePct === "number"
                      ? `${risk.directEquityExposurePct.toFixed(1)}%`
                      : "—"}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.textMuted }]}>Open positions</Text>
                  <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                    {typeof risk.openPositionCount === "number" ? risk.openPositionCount : "—"}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.textMuted }]}>Cash reserve %</Text>
                  <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                    {typeof risk.cashPct === "number" ? `${risk.cashPct.toFixed(1)}%` : "—"}
                  </Text>
                </View>
              </>
            ) : null}
          </TonalCard>
        )}
          </MotionReveal>
        </View>
      </ScrollView>

      {/* Confirm BUY / SELL Sheet — Full editable execution price, qty & charges */}
      <BottomSheet
        visible={Boolean(tradeModal)}
        title={tradeModal ? `Record ${tradeModal.mode} · ${tradeModal.item.symbol}` : ""}
        subtitle="Logs actual execution price, quantity & brokerage/taxes"
        onClose={() => setTradeModal(null)}
      >
        <View style={{ gap: 12 }}>
          <View style={styles.twoCol}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Executed Price (₹) *</Text>
              <TextInput
                value={execPrice}
                onChangeText={setExecPrice}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Quantity *</Text>
              <TextInput
                value={execQty}
                onChangeText={setExecQty}
                keyboardType="number-pad"
                placeholder="1"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
              Brokerage & Taxes Override (₹)
            </Text>
            <TextInput
              value={execCharges}
              onChangeText={setExecCharges}
              keyboardType="decimal-pad"
              placeholder={String(chargeBreakdown.totalCharges)}
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>

          <TonalSub style={{ padding: 14, gap: 6 }}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Gross trade value</Text>
              <Text style={[styles.kvVal, { color: colors.textPrimary }]}>
                {formatCurrencyAmount(tradeVal, currencyCode)}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textMuted }]}>Est. STT + Stamp + GST</Text>
              <Text style={[styles.kvVal, { color: colors.textSecondary }]}>
                ₹{chargeBreakdown.totalCharges.toFixed(2)}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, { color: colors.textPrimary, fontWeight: "600" }]}>
                {tradeModal?.mode === "SELL" ? "Net proceeds" : "Total outlay"}
              </Text>
              <Text style={[styles.kvVal, { color: colors.accent }]}>
                {formatCurrencyAmount(
                  tradeModal?.mode === "SELL"
                    ? Math.max(0, tradeVal - (parseFloat(execCharges) || 0))
                    : tradeVal + (parseFloat(execCharges) || 0),
                  currencyCode,
                )}
              </Text>
            </View>
          </TonalSub>

          <Pressable
            disabled={busy}
            onPress={() => void handleConfirmTrade()}
            style={[styles.tradeBtn, { backgroundColor: colors.ctaBg }]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.tradeBtnText, { color: colors.ctaText }]}>
                Confirm {tradeModal?.mode}
              </Text>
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
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  toolbarLeft: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, flexWrap: "wrap" },
  miniBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 },
  miniBtnText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  recCard: { padding: 16, gap: 12 },
  recTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  symRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  symText: { fontFamily: "Hanken Grotesk", fontSize: 16, fontWeight: "700" },
  typeBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  typeText: { fontFamily: "Inter", fontSize: 10, fontWeight: "700" },
  recMeta: { fontFamily: "Inter", fontSize: 11, marginTop: 3 },
  priceGrid: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 8 },
  pgLabel: { fontFamily: "Inter", fontSize: 10 },
  pgVal: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", marginTop: 2, fontVariant: ["tabular-nums"] },
  thesis: { fontFamily: "Inter", fontSize: 12, lineHeight: 18 },
  tradeBtn: { height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  tradeBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  capCard: { padding: 18, gap: 12 },
  kvRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  kvKey: { fontFamily: "Inter", fontSize: 12 },
  kvVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  div: { borderTopWidth: StyleSheet.hairlineWidth, marginVertical: 4 },
  constraintBox: { padding: 12, gap: 3, marginTop: 2 },
  constraintLabel: { fontFamily: "Inter", fontSize: 10, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.6 },
  constraintVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", lineHeight: 17 },
  constraintReason: { fontFamily: "Inter", fontSize: 11, lineHeight: 16, marginTop: 2 },
  twoCol: { flexDirection: "row", gap: 10 },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  input: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
});

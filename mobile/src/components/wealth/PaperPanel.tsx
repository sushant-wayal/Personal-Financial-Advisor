import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { apiUrl } from "../../lib/apiBaseUrl";
import { formatCurrencyAmount, useCurrency } from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import { ConfirmModal } from "../ConfirmModal";
import {
  BottomSheet,
  EmptyStateCard,
  TonalCard,
  TonalSub,
  useToast,
} from "../ui/NorthPrimitives";
import { CardLinesSkeleton } from "../ui/NorthSkeletons";

export type PaperTrade = {
  id: string;
  symbol: string;
  exchange: string;
  strategy: string;
  side: "BUY" | "SELL";
  quantity: number;
  entryPrice: number;
  entryDate: string;
  exitPrice: number | null;
  exitDate: string | null;
  stopLoss: number;
  targetPrice: number | null;
  status: string;
  pnl: number;
  pnlPct: number;
  costs: number;
  holdingDays: number;
  exitReason: string | null;
};

export type PaperPortfolio = {
  virtualCash: number;
  initialCash: number;
  positions: PaperTrade[];
  closedTrades: PaperTrade[];
  totalEquity: number;
  equityPeak: number;
  drawdownPct: number;
  totalPnl: number;
  totalCosts: number;
  winRate: number;
  tradeCount: number;
  startDate: string;
};

async function paperJson(options?: RequestInit) {
  const res = await fetch(apiUrl("/api/stock-intelligence/paper"), options);
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new Error("Network response error.");
  const data = await res.json();
  if (!res.ok || data.ok === false) throw new Error(data.error || "Paper trading request failed");
  return data;
}

export function PaperPanel({ refreshSignal }: { refreshSignal: number }) {
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();

  const [portfolio, setPortfolio] = useState<PaperPortfolio | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [exitTarget, setExitTarget] = useState<PaperTrade | null>(null);
  const [exitPrice, setExitPrice] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await paperJson();
      if (data.portfolio) setPortfolio(data.portfolio as PaperPortfolio);
    } catch (e) {
      showError("Paper Portfolio", e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load, refreshSignal]);

  const handleSync = async () => {
    setBusy(true);
    try {
      const data = await paperJson({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SYNC" }),
      });
      if (data.portfolio) setPortfolio(data.portfolio as PaperPortfolio);
      showToast("Paper positions marked to market", "success");
    } catch (e) {
      showError("Sync Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setResetOpen(false);
    setBusy(true);
    try {
      const data = await paperJson({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET", initialCash: 100000 }),
      });
      if (data.portfolio) setPortfolio(data.portfolio as PaperPortfolio);
      showToast("Paper portfolio reset to ₹1L", "success");
    } catch (e) {
      showError("Reset Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSell = async () => {
    if (!exitTarget) return;
    const price = parseFloat(exitPrice);
    if (!Number.isFinite(price) || price <= 0) {
      showError("Invalid Price", "Enter a valid exit price.");
      return;
    }
    setBusy(true);
    try {
      const data = await paperJson({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SELL",
          tradeId: exitTarget.id,
          exitPrice: price,
          exitReason: "MANUAL_EXIT",
        }),
      });
      if (data.portfolio) setPortfolio(data.portfolio as PaperPortfolio);
      setExitTarget(null);
      showToast(`Paper exit · ${exitTarget.symbol}`, "success");
    } catch (e) {
      showError("Exit Error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !portfolio) {
    return (
      <TonalCard style={styles.card}>
        <CardLinesSkeleton lines={4} />
      </TonalCard>
    );
  }

  if (!portfolio) {
    return (
      <EmptyStateCard
        icon="layers"
        message="Unable to load paper portfolio."
        actionLabel="Retry"
        onAction={() => void load()}
      />
    );
  }

  const pnlColor = portfolio.totalPnl >= 0 ? colors.pos : colors.neg;

  return (
    <View style={{ gap: 12 }}>
      <TonalCard style={styles.card}>
        <View style={styles.headRow}>
          <View>
            <Text style={[styles.muted, { color: colors.textMuted }]}>Virtual equity</Text>
            <Text style={[styles.equityVal, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(portfolio.totalEquity, currencyCode)}
            </Text>
          </View>
          <View style={styles.headBtns}>
            <Pressable
              disabled={busy}
              onPress={() => void handleSync()}
              style={[styles.miniBtn, { backgroundColor: colors.bgElevated }]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <Text style={[styles.miniBtnText, { color: colors.accent }]}>Sync</Text>
              )}
            </Pressable>
            <Pressable
              disabled={busy}
              onPress={() => setResetOpen(true)}
              style={[styles.miniBtn, { backgroundColor: colors.negSoft }]}
            >
              <Text style={[styles.miniBtnText, { color: colors.neg }]}>Reset</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.statsGrid}>
          <TonalSub style={styles.statBox}>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>Cash</Text>
            <Text style={[styles.statVal, { color: colors.textPrimary }]}>
              {formatCurrencyAmount(portfolio.virtualCash, currencyCode)}
            </Text>
          </TonalSub>
          <TonalSub style={styles.statBox}>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>Realized P&L</Text>
            <Text style={[styles.statVal, { color: pnlColor }]}>
              {portfolio.totalPnl >= 0 ? "+" : ""}
              {formatCurrencyAmount(portfolio.totalPnl, currencyCode)}
            </Text>
          </TonalSub>
        </View>
        <View style={styles.statsGrid}>
          <TonalSub style={styles.statBox}>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>Win rate</Text>
            <Text style={[styles.statVal, { color: colors.textPrimary }]}>
              {portfolio.winRate.toFixed(1)}%
            </Text>
          </TonalSub>
          <TonalSub style={styles.statBox}>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>Drawdown</Text>
            <Text style={[styles.statVal, { color: portfolio.drawdownPct > 0 ? colors.warn : colors.pos }]}>
              {portfolio.drawdownPct.toFixed(2)}%
            </Text>
          </TonalSub>
        </View>
      </TonalCard>

      <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>
        Open positions ({portfolio.positions.length})
      </Text>
      {portfolio.positions.length === 0 ? (
        <EmptyStateCard
          icon="activity"
          message="No open paper positions. Tap Paper on any BUY signal to simulate a trade."
        />
      ) : (
        <View style={{ gap: 10 }}>
          {portfolio.positions.map((t) => {
            const c = t.pnl >= 0 ? colors.pos : colors.neg;
            return (
              <TonalCard key={t.id} style={styles.tradeCard}>
                <View style={styles.tradeTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sym, { color: colors.textPrimary }]}>{t.symbol}</Text>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      {t.quantity} sh · Entry ₹{t.entryPrice.toFixed(1)} · Stop ₹{t.stopLoss.toFixed(1)}
                    </Text>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={[styles.pnlText, { color: c }]}>
                      {t.pnl >= 0 ? "+" : ""}₹{t.pnl.toFixed(0)}
                    </Text>
                    <Text style={[styles.meta, { color: c }]}>
                      {t.pnlPct >= 0 ? "+" : ""}{t.pnlPct.toFixed(2)}%
                    </Text>
                  </View>
                </View>
                <Pressable
                  disabled={busy}
                  onPress={() => {
                    setExitTarget(t);
                    setExitPrice((t.entryPrice + (t.quantity > 0 ? t.pnl / t.quantity : 0)).toFixed(2));
                  }}
                  style={[styles.exitBtn, { backgroundColor: colors.bgElevated }]}
                >
                  <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                    Exit Position
                  </Text>
                </Pressable>
              </TonalCard>
            );
          })}
        </View>
      )}

      {portfolio.closedTrades.length > 0 ? (
        <>
          <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>
            Recent closed ({portfolio.closedTrades.length})
          </Text>
          <TonalCard style={{ overflow: "hidden" }}>
            {portfolio.closedTrades.slice(0, 15).map((t, idx) => {
              const c = t.pnl >= 0 ? colors.pos : colors.neg;
              return (
                <View
                  key={t.id}
                  style={[
                    styles.closedRow,
                    idx < Math.min(portfolio.closedTrades.length, 15) - 1
                      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                      : null,
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sym, { color: colors.textPrimary, fontSize: 13 }]}>{t.symbol}</Text>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      {t.quantity} sh · {t.holdingDays}d · {t.exitReason || "CLOSED"}
                    </Text>
                  </View>
                  <Text style={[styles.pnlText, { color: c }]}>
                    {t.pnl >= 0 ? "+" : ""}₹{t.pnl.toFixed(0)}
                  </Text>
                </View>
              );
            })}
          </TonalCard>
        </>
      ) : null}

      <BottomSheet
        visible={Boolean(exitTarget)}
        title={exitTarget ? `Paper Exit · ${exitTarget.symbol}` : ""}
        subtitle="Simulated fill — does not touch real money"
        onClose={() => setExitTarget(null)}
      >
        <View style={{ gap: 12 }}>
          <TextInput
            value={exitPrice}
            onChangeText={setExitPrice}
            keyboardType="decimal-pad"
            placeholder="Exit price"
            placeholderTextColor={colors.textMuted}
            style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <Pressable
            disabled={busy}
            onPress={() => void handleConfirmSell()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                Confirm Paper Sell
              </Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>

      <ConfirmModal
        visible={resetOpen}
        title="Reset Paper Portfolio"
        description="Clear all virtual trades and reset cash back to ₹1,00,000?"
        onConfirm={() => void handleReset()}
        onCancel={() => setResetOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 12 },
  headRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  headBtns: { flexDirection: "row", gap: 6 },
  muted: { fontFamily: "Inter", fontSize: 11, fontWeight: "500" },
  equityVal: { fontFamily: "Hanken Grotesk", fontSize: 22, fontWeight: "600", fontVariant: ["tabular-nums"] },
  miniBtn: { paddingHorizontal: 12, height: 32, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  miniBtnText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  statsGrid: { flexDirection: "row", gap: 8 },
  statBox: { flex: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 2 },
  statLabel: { fontFamily: "Inter", fontSize: 10, fontWeight: "500" },
  statVal: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  sectionLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", paddingHorizontal: 4 },
  tradeCard: { padding: 14, gap: 10 },
  tradeTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  sym: { fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" },
  meta: { fontFamily: "Inter", fontSize: 11, marginTop: 2, fontVariant: ["tabular-nums"] },
  pnlText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
  exitBtn: { height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  closedRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
  input: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  primaryBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
});

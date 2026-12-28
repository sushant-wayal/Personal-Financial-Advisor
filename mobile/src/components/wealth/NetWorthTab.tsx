import React, { useCallback, useMemo, useState } from "react";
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
import { useFocusEffect, useRouter } from "expo-router";
import { fetchNetWorth, updateBrokerBalance, type NetWorthData } from "../../lib/networthApi";
import { clearClientCache } from "../../lib/clientCache";
import { useLiveStockQuotes } from "../../hooks/useLiveStockQuotes";
import { LiveMarketBadge } from "../LiveStockTicker";
import {
  formatCurrencyAmount,
  formatIndianAmountInput,
  parseIndianAmountInput,
  useCurrency,
} from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import {
  BottomSheet,
  EmptyStateCard,
  TonalCard,
  formatCompactINR,
  useSwipeTabLock,
  formatSplitAmount,
  useToast,
} from "../ui/NorthPrimitives";
import { NetWorthSkeleton } from "../ui/NorthSkeletons";

type FilterTab = "ALL" | "INVESTMENTS" | "DEPOSITS" | "REAL_ASSETS" | "LIABILITIES";

type GroupMeta = {
  type: string;
  label: string;
  category: "asset" | "liability";
  icon: React.ComponentProps<typeof Feather>["name"];
  filter: FilterTab;
};

const GROUP_METAS: Record<string, GroupMeta> = {
  mutualFund: { type: "mutualFund", label: "Mutual Fund", category: "asset", icon: "pie-chart", filter: "INVESTMENTS" },
  stock: { type: "stock", label: "Stock", category: "asset", icon: "trending-up", filter: "INVESTMENTS" },
  pPFAccount: { type: "pPFAccount", label: "PPF Account", category: "asset", icon: "shield", filter: "DEPOSITS" },
  ePFAccount: { type: "ePFAccount", label: "EPF Account", category: "asset", icon: "briefcase", filter: "DEPOSITS" },
  fDAccount: { type: "fDAccount", label: "Fixed Deposit", category: "asset", icon: "lock", filter: "DEPOSITS" },
  rDAccount: { type: "rDAccount", label: "Recurring Deposit", category: "asset", icon: "repeat", filter: "DEPOSITS" },
  receivableAsset: { type: "receivableAsset", label: "Receivable", category: "asset", icon: "arrow-down-left", filter: "DEPOSITS" },
  jewelleryAsset: { type: "jewelleryAsset", label: "Gold & Jewellery", category: "asset", icon: "award", filter: "REAL_ASSETS" },
  vehicleAsset: { type: "vehicleAsset", label: "Vehicle", category: "asset", icon: "truck", filter: "REAL_ASSETS" },
  apartmentAsset: { type: "apartmentAsset", label: "Apartment", category: "asset", icon: "home", filter: "REAL_ASSETS" },
  plotAsset: { type: "plotAsset", label: "Plot / Land", category: "asset", icon: "map", filter: "REAL_ASSETS" },
  independentPropertyAsset: { type: "independentPropertyAsset", label: "Property", category: "asset", icon: "home", filter: "REAL_ASSETS" },
  loanLiability: { type: "loanLiability", label: "Loan", category: "liability", icon: "percent", filter: "LIABILITIES" },
  creditCardLiability: { type: "creditCardLiability", label: "Credit Card", category: "liability", icon: "credit-card", filter: "LIABILITIES" },
  bnplLiability: { type: "bnplLiability", label: "BNPL", category: "liability", icon: "shopping-bag", filter: "LIABILITIES" },
  borrowedLiability: { type: "borrowedLiability", label: "Borrowed", category: "liability", icon: "users", filter: "LIABILITIES" },
};

function getItemTitle(item: Record<string, unknown>, type: string): string {
  switch (type) {
    case "mutualFund":
      return String(item.schemeName || "Mutual Fund");
    case "stock":
      return `${String(item.symbol || "Stock")} (${String(item.exchange || "NSE")})`;
    case "pPFAccount":
      return "Public Provident Fund";
    case "ePFAccount":
      return "Employee Provident Fund";
    case "fDAccount":
      return `${String(item.bankName || "Bank")} FD`;
    case "rDAccount":
      return `${String(item.bankName || "Bank")} RD`;
    case "receivableAsset":
      return String(item.name || "Receivable");
    case "jewelleryAsset":
      return `${String(item.metalType || "Gold")} (${String(item.purity || "")}K)`;
    case "vehicleAsset":
      return `${String(item.brand || "")} ${String(item.modelName || "Vehicle")}`.trim();
    case "apartmentAsset":
      return String(item.projectName || item.city || "Apartment");
    case "plotAsset":
    case "independentPropertyAsset":
      return `${item.locality ? `${String(item.locality)}, ` : ""}${String(item.city || "Property")}`;
    case "loanLiability":
      return `${String(item.loanType || "Personal")} Loan`;
    case "creditCardLiability":
      return String(item.provider || "Credit Card");
    case "bnplLiability":
      return String(item.provider || "Pay Later");
    case "borrowedLiability":
      return String(item.lenderName || "Borrowed Money");
    default:
      return String(item.name || item.bankName || "Holding");
  }
}

function getItemSubtitle(item: Record<string, unknown>, type: string): string {
  switch (type) {
    case "mutualFund": {
      const units = Number(item.currentUnits || 0);
      const nav = Number(item.currentNav || 0);
      return units > 0 && nav > 0 ? `${units.toFixed(2)} units @ ₹${nav.toFixed(2)}` : `${String(item.planType || "")} ${String(item.option || "")}`.trim();
    }
    case "stock": {
      const qty = Number(item.currentQuantity || 0);
      const price = Number(item.currentPrice || 0);
      return qty > 0 ? `${qty} shares @ ₹${price.toFixed(2)}` : "Equity holding";
    }
    case "ePFAccount": {
      const rate = Number(item.currentInterestRate || 0);
      const isMonthly = String(item.interestCreditFrequency || "YEARLY").toUpperCase() === "MONTHLY";
      const accrued = Number(item.accruedInterest || 0);
      const parts = [
        rate > 0 ? `${rate}% p.a.` : "EPF Account",
        isMonthly ? "Monthly" : "Yearly",
      ];
      if (!isMonthly && accrued > 0) {
        parts.push(`+₹${Math.round(accrued).toLocaleString("en-IN")} accrued`);
      }
      return parts.join(" · ");
    }
    case "fDAccount":
    case "rDAccount":
      return item.annualInterestRate ? `${String(item.annualInterestRate)}% p.a.` : "Deposit";
    case "loanLiability":
      return item.interestRate ? `${String(item.interestRate)}% · EMI ₹${Math.round(Number(item.emiAmount || 0)).toLocaleString("en-IN")}` : "Loan";
    case "creditCardLiability":
      return item.paymentDueDay ? `Due day ${String(item.paymentDueDay)}` : "Credit Card";
    case "bnplLiability":
      return item.paymentDueDay ? `Due day ${String(item.paymentDueDay)}` : "BNPL";
    default:
      return GROUP_METAS[type]?.label || "Account";
  }
}

function getItemValue(item: Record<string, unknown>, category: "asset" | "liability"): number {
  if (category === "liability") {
    return Number(item.outstandingBalance ?? item.currentOutstanding ?? item.outstandingAmount ?? item.amount ?? 0);
  }
  return Number(item.currentWorth ?? item.currentBalance ?? item.principalAmount ?? item.value ?? 0);
}

export function NetWorthTab({ initialFilter }: { initialFilter?: FilterTab } = {}) {
  const router = useRouter();
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();
  const { showToast } = useToast();
  const { showError } = useAlert();
  const setSwipeLocked = useSwipeTabLock();

  const [data, setData] = useState<NetWorthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterTab>(initialFilter ?? "ALL");
  const [prevInitialFilter, setPrevInitialFilter] = useState(initialFilter);
  if (initialFilter !== prevInitialFilter) {
    setPrevInitialFilter(initialFilter);
    if (initialFilter) setFilter(initialFilter);
  }

  const [brokerOpen, setBrokerOpen] = useState(false);
  const [brokerInput, setBrokerInput] = useState("");
  const [savingBroker, setSavingBroker] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchNetWorth();
      setData(res);
    } catch (e) {
      showError("Load Failed", e instanceof Error ? e.message : "Failed to load net worth");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const stockSymbols = useMemo(() => {
    const stocks = (data?.assets?.stock ?? []) as Array<{ symbol?: string }>;
    return stocks.map((s) => s.symbol || "").filter(Boolean);
  }, [data]);

  const { getQuote, marketStatus } = useLiveStockQuotes(stockSymbols);

  const brokerBalance = useMemo(() => {
    const rows = (data?.assets?.["Broker Balance"] ?? []) as Array<{ currentWorth?: number }>;
    return Number(rows[0]?.currentWorth ?? 0);
  }, [data]);

  const bankBalance = useMemo(() => {
    const rows = (data?.assets?.["Bank Balance"] ?? []) as Array<{ currentWorth?: number }>;
    return Number(rows[0]?.currentWorth ?? 0);
  }, [data]);

  const rows = useMemo(() => {
    if (!data) return [] as Array<{
      id: string;
      type: string;
      category: "asset" | "liability";
      filter: FilterTab;
      icon: React.ComponentProps<typeof Feather>["name"];
      title: string;
      subtitle: string;
      value: number;
      changePct?: number;
      editable: boolean;
    }>;

    const out: Array<{
      id: string;
      type: string;
      category: "asset" | "liability";
      filter: FilterTab;
      icon: React.ComponentProps<typeof Feather>["name"];
      title: string;
      subtitle: string;
      value: number;
      changePct?: number;
      editable: boolean;
    }> = [];

    // Virtual cash balances
    if (filter === "ALL" || filter === "DEPOSITS") {
      out.push({
        id: "bank_balance",
        type: "Bank Balance",
        category: "asset",
        filter: "DEPOSITS",
        icon: "dollar-sign",
        title: "Liquid Cash",
        subtitle: "Primary bank balance",
        value: bankBalance,
        editable: false,
      });
    }
    if (filter === "ALL" || filter === "INVESTMENTS") {
      out.push({
        id: "broker_balance",
        type: "Broker Balance",
        category: "asset",
        filter: "INVESTMENTS",
        icon: "briefcase",
        title: "Broker Cash",
        subtitle: "Uninvested trading balance",
        value: brokerBalance,
        editable: false,
      });
    }

    for (const [type, meta] of Object.entries(GROUP_METAS)) {
      if (filter !== "ALL" && meta.filter !== filter) continue;
      const bucket = meta.category === "asset" ? data.assets?.[type] : data.liabilities?.[type];
      if (!Array.isArray(bucket)) continue;
      bucket.forEach((item, idx) => {
        const rec = item as Record<string, unknown>;
        const rawVal = getItemValue(rec, meta.category);
        const sym = type === "stock" ? String(rec.symbol || "") : "";
        const quote = sym ? getQuote(sym) : undefined;
        const qty = Number(rec.currentQuantity || 0);
        const value = quote && qty > 0 ? quote.price * qty : rawVal;
        out.push({
          id: String(rec.id || `${type}-${idx}`),
          type,
          category: meta.category,
          filter: meta.filter,
          icon: meta.icon,
          title: getItemTitle(rec, type),
          subtitle: getItemSubtitle(rec, type),
          value: meta.category === "liability" ? -Math.abs(value) : value,
          changePct: quote?.changePercent,
          editable: Boolean(rec.id),
        });
      });
    }
    return out;
  }, [data, filter, bankBalance, brokerBalance, getQuote]);

  const handleSaveBroker = async () => {
    const val = Number(parseIndianAmountInput(brokerInput));
    if (!Number.isFinite(val) || val < 0) {
      showError("Invalid Balance", "Enter zero or a positive amount.");
      return;
    }
    setSavingBroker(true);
    try {
      await updateBrokerBalance(val);
      clearClientCache();
      setBrokerOpen(false);
      showToast("Broker balance updated", "success");
      void load();
    } catch (e) {
      showError("Update Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSavingBroker(false);
    }
  };

  if (loading && !data) {
    return <NetWorthSkeleton />;
  }

  const totalNetWorth = data?.totals?.netWorth;
  const split = typeof totalNetWorth === "number" ? formatSplitAmount(totalNetWorth, currencyCode) : null;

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
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <Text style={[styles.labelMuted, { color: colors.textMuted }]}>Total net worth</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {stockSymbols.length > 0 ? (
                <LiveMarketBadge isOpen={marketStatus?.isOpen} session={marketStatus?.session} />
              ) : null}
              <Pressable
                onPress={() => {
                  setBrokerInput(formatIndianAmountInput(String(brokerBalance)));
                  setBrokerOpen(true);
                }}
                style={[styles.brokerPill, { backgroundColor: colors.bgSurface }]}
              >
                <Text style={[styles.brokerPillText, { color: colors.accent }]}>
                  Broker {formatCompactINR(brokerBalance, currencyCode)}
                </Text>
              </Pressable>
            </View>
          </View>
          <View style={styles.amountRow}>
            {split ? (
              <>
                <Text style={[styles.prefix, { color: colors.textMuted }]}>{split.prefix}</Text>
                <Text style={[styles.digits, { color: colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit>
                  {split.digits}
                </Text>
              </>
            ) : (
              <Text style={[styles.digits, { color: colors.textMuted }]}>—</Text>
            )}
          </View>
          <View style={styles.metaRow}>
            <Text style={[styles.metaVal, { color: colors.pos }]}>
              Assets {typeof data?.totals?.assets === "number" ? formatCompactINR(data.totals.assets, currencyCode) : "—"}
            </Text>
            <Text style={{ color: colors.dividerStrong }}>•</Text>
            <Text style={[styles.metaVal, { color: colors.neg }]}>
              Debt {typeof data?.totals?.liabilities === "number" ? `-${formatCompactINR(data.totals.liabilities, currencyCode)}` : "—"}
            </Text>
          </View>
        </View>

        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
          onTouchStart={() => setSwipeLocked(true)}
          onTouchEnd={() => setSwipeLocked(false)}
          onTouchCancel={() => setSwipeLocked(false)}
          onScrollEndDrag={() => setSwipeLocked(false)}
          onMomentumScrollEnd={() => setSwipeLocked(false)}
        >
          {(
            [
              { id: "ALL", label: "All" },
              { id: "INVESTMENTS", label: "Investments" },
              { id: "DEPOSITS", label: "Deposits" },
              { id: "REAL_ASSETS", label: "Real Assets" },
              { id: "LIABILITIES", label: "Liabilities" },
            ] as Array<{ id: FilterTab; label: string }>
          ).map((f) => {
            const active = filter === f.id;
            return (
              <Pressable
                key={f.id}
                onPress={() => setFilter(f.id)}
                style={[
                  styles.chip,
                  { backgroundColor: active ? colors.accentContainer : colors.bgSurface },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? colors.accentContainerText : colors.textSecondary },
                  ]}
                >
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {rows.length === 0 ? (
          <EmptyStateCard
            icon="briefcase"
            message="No holdings in this category yet."
            actionLabel="Add Account"
            onAction={() => router.push("/networth/add")}
          />
        ) : (
          <TonalCard style={styles.listCard}>
            {rows.map((item, idx) => (
              <Pressable
                key={`${item.type}-${item.id}`}
                onPress={() => {
                  if (item.id === "broker_balance") {
                    setBrokerInput(formatIndianAmountInput(String(brokerBalance)));
                    setBrokerOpen(true);
                  } else if (item.editable) {
                    router.push({ pathname: "/networth/form", params: { type: item.type, id: item.id } });
                  }
                }}
                style={({ pressed }) => [
                  styles.row,
                  idx < rows.length - 1
                    ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                    : null,
                  { opacity: pressed ? 0.78 : 1 },
                ]}
              >
                <View style={[styles.iconBox, { backgroundColor: colors.bgElevated }]}>
                  <Feather
                    name={item.icon}
                    size={16}
                    color={item.value < 0 ? colors.neg : colors.textSecondary}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.rowTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={[styles.rowSub, { color: colors.textMuted }]} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text
                    style={[
                      styles.rowVal,
                      { color: item.value < 0 ? colors.neg : colors.textPrimary },
                    ]}
                  >
                    {formatCurrencyAmount(item.value, currencyCode)}
                  </Text>
                  {typeof item.changePct === "number" ? (
                    <Text
                      style={[
                        styles.rowDelta,
                        { color: item.changePct >= 0 ? colors.pos : colors.neg },
                      ]}
                    >
                      {item.changePct >= 0 ? "+" : ""}
                      {item.changePct.toFixed(2)}%
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            ))}
          </TonalCard>
        )}
      </ScrollView>

      <BottomSheet
        visible={brokerOpen}
        title="Update Broker Balance"
        subtitle="Uninvested cash sitting in Groww / Zerodha"
        onClose={() => setBrokerOpen(false)}
      >
        <View style={{ gap: 12 }}>
          <TextInput
            value={brokerInput}
            onChangeText={(t) => setBrokerInput(formatIndianAmountInput(t))}
            placeholder={`Amount (${currencySymbol})`}
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
            style={[styles.input, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <Pressable
            disabled={savingBroker}
            onPress={() => void handleSaveBroker()}
            style={[styles.saveBtn, { backgroundColor: colors.ctaBg }]}
          >
            {savingBroker ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.saveBtnText, { color: colors.ctaText }]}>Save Balance</Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  content: { paddingBottom: 120, gap: 16 },
  hero: { paddingHorizontal: 4, gap: 4 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  labelMuted: { fontFamily: "Inter", fontSize: 12, fontWeight: "500" },
  brokerPill: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999 },
  brokerPillText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  amountRow: { flexDirection: "row", alignItems: "baseline", gap: 4, marginTop: 2 },
  prefix: { fontFamily: "Inter", fontSize: 20, fontVariant: ["tabular-nums"] },
  digits: { fontFamily: "Inter", fontSize: 36, fontWeight: "400", letterSpacing: -0.9, fontVariant: ["tabular-nums"] },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 },
  metaVal: { fontFamily: "Inter", fontSize: 12, fontWeight: "500", fontVariant: ["tabular-nums"] },
  chipsRow: { gap: 8, paddingRight: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  chipText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  listCard: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  iconBox: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  rowTitle: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  rowSub: { fontFamily: "Inter", fontSize: 11, marginTop: 2 },
  rowVal: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  rowDelta: { fontFamily: "Inter", fontSize: 10, fontWeight: "600", marginTop: 2, fontVariant: ["tabular-nums"] },
  input: { height: 48, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
  saveBtn: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  saveBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
});

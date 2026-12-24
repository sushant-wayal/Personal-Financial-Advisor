import React, { useCallback, useEffect, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { apiUrl } from "../lib/apiBaseUrl";
import { formatCurrencyAmount, useCurrency } from "../providers/CurrencyProvider";
import { useTheme } from "../providers/ThemeProvider";
import { NorthHeader } from "../components/NorthHeader";
import { EmptyStateCard, GeminiAmbientGlow, TonalCard, formatCompactINR } from "../components/ui/NorthPrimitives";
import { HistoryListSkeleton } from "../components/ui/NorthSkeletons";

type HistoryItem = {
  id: string;
  phase: string;
  totalInvested: number;
  equity: number;
  debt: number;
  gold: number;
  investedAt: string;
  notes?: string | null;
};

export default function InvestmentHistoryScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { currencyCode } = useCurrency();

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [streak, setStreak] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(apiUrl("/api/investments/history"));
      const data = await res.json();
      if (data?.ok) {
        setHistory(Array.isArray(data.history) ? data.history : []);
        if (typeof data.streak === "number") setStreak(data.streak);
      }
    } catch {
      // ignore transient error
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

  const totalInvested = history.reduce((sum, item) => sum + Number(item.totalInvested || 0), 0);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader title="Cycle History" showBack onBack={() => router.back()} showAsk={false} />
      {loading ? (
        <HistoryListSkeleton />
      ) : (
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
            <View style={{ flex: 1 }}>
              <Text style={[styles.sumLabel, { color: colors.textMuted }]}>Lifetime invested</Text>
              <Text style={[styles.sumVal, { color: colors.textPrimary }]}>
                {formatCurrencyAmount(totalInvested, currencyCode)}
              </Text>
            </View>
            <View style={[styles.streakPill, { backgroundColor: colors.posSoft }]}>
              <Text style={[styles.streakText, { color: colors.pos }]}>{streak} streak</Text>
            </View>
          </TonalCard>

          {history.length === 0 ? (
            <EmptyStateCard icon="clock" message="No past investment cycles recorded yet." />
          ) : (
            <TonalCard style={styles.listCard}>
              {history.map((item, idx) => (
                <View
                  key={item.id}
                  style={[
                    styles.row,
                    idx < history.length - 1
                      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                      : null,
                  ]}
                >
                  <View style={styles.rowTop}>
                    <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
                      {(() => {
                        const d = new Date(item.investedAt);
                        return `${d.toLocaleDateString("en-IN", { month: "long" })}, ${d.getFullYear()}`;
                      })()}
                    </Text>
                    <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                      {formatCurrencyAmount(item.totalInvested, currencyCode)}
                    </Text>
                  </View>
                  <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11, fontVariant: ["tabular-nums"] }}>
                    Equity {formatCompactINR(item.equity, currencyCode)} · Debt {formatCompactINR(item.debt, currencyCode)} · Gold {formatCompactINR(item.gold, currencyCode)}
                  </Text>
                </View>
              ))}
            </TonalCard>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 14 },
  summaryCard: { padding: 18, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  sumLabel: { fontFamily: "Inter", fontSize: 11 },
  sumVal: { fontFamily: "Inter", fontSize: 24, fontWeight: "500", marginTop: 2, fontVariant: ["tabular-nums"] },
  streakPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  streakText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  listCard: { overflow: "hidden" },
  row: { paddingHorizontal: 16, paddingVertical: 14, gap: 4 },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
});

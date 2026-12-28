import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import Markdown from "react-native-markdown-display";
import { apiUrl } from "../lib/apiBaseUrl";
import { fetchCachedValue } from "../lib/clientCache";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { NoriMascot } from "../components/NoriMascot";
import { EmptyStateCard, GeminiAmbientGlow, MotionReveal, TonalCard, useToast } from "../components/ui/NorthPrimitives";
import { CardLinesSkeleton, InsightsSkeleton } from "../components/ui/NorthSkeletons";

type Insight = {
  id?: string;
  type?: string;
  message: string;
  score?: number | null;
  createdAt?: string;
};

function labelForType(type?: string): string {
  const map: Record<string, string> = {
    ai_summary: "AI Summary",
    savings_rate: "Savings Rate",
    burn_rate: "Burn Rate",
    runway: "Runway",
    activity_snapshot: "Activity",
    large_expense: "Large Expense",
    merchant_frequency: "Merchant Pattern",
    monthly_spend_trend: "Spend Trend",
    top_category: "Top Category",
    behavior_weekend_spend: "Weekend Spend",
    late_food: "Late-Night Food",
    weekend_concentration: "Weekend Share",
    behavior_top_merchant: "Top Merchant",
  };
  return map[type || ""] ?? "Insight";
}

type MdBlock =
  | { kind: "markdown"; content: string }
  | { kind: "table"; headers: string[]; rows: string[][] };

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = parseTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitMarkdownTables(raw: string): MdBlock[] {
  const lines = raw.split(/\r?\n/);
  const blocks: MdBlock[] = [];
  let textBuf: string[] = [];

  const flushText = () => {
    const joined = textBuf.join("\n").trim();
    if (joined) blocks.push({ kind: "markdown", content: joined });
    textBuf = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const next = lines[i + 1];
    if (
      line.includes("|") &&
      next !== undefined &&
      isSeparatorRow(next)
    ) {
      flushText();
      const headers = parseTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
        const parsed = parseTableRow(lines[i]);
        if (parsed.length > 0) {
          rows.push(Array.from({ length: headers.length }, (_, idx) => parsed[idx] ?? "—"));
        }
        i += 1;
      }
      blocks.push({ kind: "table", headers, rows });
      continue;
    }
    textBuf.push(line);
    i += 1;
  }
  flushText();
  return blocks;
}

function stripInlineMd(text: string): string {
  return text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim();
}

export default function InsightsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { showToast } = useToast();

  const [insights, setInsights] = useState<Insight[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    try {
      setError(null);
      const list = await fetchCachedValue<Insight[]>(
        "insights:generate",
        async () => {
          const res = await fetch(apiUrl("/api/insights/generate"), { cache: "no-store" });
          const payload = await res.json();
          if (!res.ok || payload.ok === false) {
            throw new Error(payload.error || "Failed to load insights");
          }
          return Array.isArray(payload.insights) ? payload.insights : [];
        },
        { force },
      );
      setInsights(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const regenerate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/insights/generate"), { method: "POST" });
      const payload = await res.json().catch(() => null);
      if (!res.ok || payload?.ok === false) {
        throw new Error(payload?.error || "Failed to regenerate insights");
      }
      await load(true);
      showToast("Insights refreshed", "success");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
      setRefreshing(false);
    }
  };

  const aiSummary = useMemo(() => insights.find((i) => i.type === "ai_summary") ?? null, [insights]);
  const items = useMemo(() => insights.filter((i) => i.type !== "ai_summary"), [insights]);
  const summaryBlocks = useMemo(
    () => (aiSummary ? splitMarkdownTables(aiSummary.message) : []),
    [aiSummary],
  );

  const mdStyles = useMemo(
    () => ({
      body: { color: colors.textSecondary, fontFamily: "Inter", fontSize: 13, lineHeight: 20 },
      strong: { color: colors.textPrimary, fontWeight: "600" as const },
      heading2: { color: colors.textPrimary, fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" as const, marginTop: 8 },
      heading3: { color: colors.textPrimary, fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" as const, marginTop: 6 },
      paragraph: { marginTop: 0, marginBottom: 6 },
      bullet_list_icon: { color: colors.accent },
      hr: { backgroundColor: colors.dividerStrong, height: StyleSheet.hairlineWidth, marginVertical: 12 },
      code_inline: { backgroundColor: colors.bgElevated, color: colors.accent, borderRadius: 4, paddingHorizontal: 4 },
    }),
    [colors],
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader
        title="Insights"
        showBack
        onBack={() => router.back()}
        showAsk={false}
        showProfile
        rightAction={
          <HeaderCircleButton
            icon="refresh-cw"
            label="Regenerate insights"
            disabled={generating}
            onPress={() => void regenerate()}
          />
        }
      />

      {loading ? (
        <InsightsSkeleton />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void regenerate();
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

          {generating ? (
            <TonalCard style={styles.genBanner}>
              <Text style={[styles.genText, { color: colors.textSecondary }]}>Regenerating insights...</Text>
              <CardLinesSkeleton lines={2} />
            </TonalCard>
          ) : null}

          {items.length > 0 ? (
            <MotionReveal delay={0}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={272}
              contentContainerStyle={styles.carouselContent}
              style={styles.carousel}
            >
              {items.map((ins, idx) => (
                <TonalCard key={ins.id ?? `${ins.type ?? "i"}-${idx}`} style={styles.carouselCard}>
                  <View style={styles.cardTop}>
                    <Text style={[styles.typeLabel, { color: colors.accent }]} numberOfLines={1}>
                      {labelForType(ins.type)}
                    </Text>
                    {typeof ins.score === "number" ? (
                      <View style={[styles.scorePill, { backgroundColor: colors.bgElevated }]}>
                        <Text style={[styles.scoreText, { color: colors.pos }]}>{Math.round(ins.score)}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.cardMsg, { color: colors.textSecondary }]}>
                    {ins.message}
                  </Text>
                </TonalCard>
              ))}
            </ScrollView>
            </MotionReveal>
          ) : null}

          {aiSummary ? (
            <MotionReveal delay={70}>
            <TonalCard style={[styles.summaryCard, { overflow: "hidden" }]}>
              <GeminiAmbientGlow pulse={generating} style={{ height: 150 }} />
              <View style={styles.summaryHead}>
                <NoriMascot size={28} mood={generating ? "thinking" : "happy"} showShadow={false} />
                <Text style={[styles.summaryTitle, { color: colors.textPrimary }]}>Nori&apos;s Summary</Text>
              </View>
              <View style={{ gap: 10 }}>
                {summaryBlocks.map((block, bIdx) => {
                  if (block.kind === "markdown") {
                    return <Markdown key={`md-${bIdx}`} style={mdStyles}>{block.content}</Markdown>;
                  }
                  const colCount = block.headers.length;
                  const colWidths = block.headers.map((_, cIdx) => (cIdx === 0 ? 124 : colCount <= 2 ? 120 : 108));
                  return (
                    <View key={`tbl-${bIdx}`} style={{ gap: 4 }}>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ minWidth: "100%" }}
                      >
                        <View style={[styles.tableBox, { backgroundColor: colors.bgElevated }]}>
                          <View style={[styles.tableHeaderRow, { borderBottomColor: colors.dividerStrong }]}>
                            {block.headers.map((h, hIdx) => (
                              <View key={`th-${hIdx}`} style={[styles.tableCellWrap, { width: colWidths[hIdx] }]}>
                                <Text style={[styles.tableHeaderText, { color: colors.textMuted }]} numberOfLines={2}>
                                  {stripInlineMd(h)}
                                </Text>
                              </View>
                            ))}
                          </View>
                          {block.rows.map((row, rIdx) => (
                            <View
                              key={`tr-${rIdx}`}
                              style={[
                                styles.tableRow,
                                rIdx < block.rows.length - 1
                                  ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                                  : null,
                              ]}
                            >
                              {row.map((cell, cIdx) => (
                                <View key={`td-${rIdx}-${cIdx}`} style={[styles.tableCellWrap, { width: colWidths[cIdx] }]}>
                                  <Text
                                    style={[
                                      styles.tableCellText,
                                      {
                                        color: cIdx === 0 ? colors.textPrimary : colors.textSecondary,
                                        fontWeight: cIdx === 0 ? "600" : "400",
                                        fontVariant: ["tabular-nums"],
                                      },
                                    ]}
                                  >
                                    {stripInlineMd(cell)}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          ))}
                        </View>
                      </ScrollView>
                      {colCount >= 3 ? (
                        <Text style={[styles.tableHint, { color: colors.textMuted }]}>Swipe to view all columns →</Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </TonalCard>
            </MotionReveal>
          ) : null}

          {items.length === 0 && !aiSummary ? (
            <EmptyStateCard
              icon="zap"
              message="No insights generated yet."
              actionLabel="Generate Insights"
              onAction={() => void regenerate()}
            />
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 14 },
  errorCard: { padding: 14, borderRadius: 16 },
  errorText: { fontFamily: "Inter", fontSize: 12 },
  genBanner: { padding: 14, borderRadius: 16, gap: 6 },
  genText: { fontFamily: "Inter", fontSize: 12 },
  summaryCard: { padding: 18, gap: 12 },
  summaryHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  summaryTitle: { fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" },
  carousel: { marginHorizontal: -20 },
  carouselContent: { paddingHorizontal: 20, gap: 12, alignItems: "flex-start" },
  carouselCard: { width: 260, padding: 16, gap: 8 },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  typeLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", flex: 1 },
  scorePill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  scoreText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] },
  cardMsg: { fontFamily: "Inter", fontSize: 13, lineHeight: 19 },
  tableBox: { borderRadius: 14, overflow: "hidden" },
  tableHeaderRow: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 9 },
  tableRow: { flexDirection: "row", paddingVertical: 9 },
  tableCellWrap: { paddingHorizontal: 10, justifyContent: "center" },
  tableHeaderText: { fontFamily: "Inter", fontSize: 10.5, fontWeight: "600" },
  tableCellText: { fontFamily: "Inter", fontSize: 12, lineHeight: 17 },
  tableHint: { fontFamily: "Inter", fontSize: 10.5, textAlign: "right" },
});

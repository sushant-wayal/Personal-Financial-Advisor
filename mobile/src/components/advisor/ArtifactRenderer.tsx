import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import Markdown from "react-native-markdown-display";
import { useTheme } from "../../providers/ThemeProvider";
import {
  beginHorizontalScroll,
  endHorizontalScroll,
  updateHorizontalScroll,
} from "../../lib/horizontalScrollPriority";
import { formatIndianAmountInput, parseIndianAmountInput } from "../../providers/CurrencyProvider";
import { NorthSwitch, TonalCard, TonalSub, progressColor } from "../ui/NorthPrimitives";
import type {
  AdvisorActionConfirmation,
  AdvisorArtifact,
  AdvisorComparisonTable,
  AdvisorDecisionSummary,
  AdvisorDirective,
  AdvisorDualMetric,
  AdvisorForm,
  AdvisorGoalCard,
  AdvisorGoalTimeline,
  AdvisorHealthCard,
  AdvisorMetricsGrid,
  AdvisorPriorityCard,
  AdvisorRecommendation,
  AdvisorRiskList,
  AdvisorSuggestedAction,
  AdvisorText,
  AdvisorWarning,
} from "../../types/advisor";

type Palette = ReturnType<typeof useTheme>["colors"];

function toneColor(tone: string | undefined, colors: Palette): string {
  switch (tone) {
    case "critical":
    case "negative":
      return colors.neg;
    case "warning":
    case "high":
      return colors.warn;
    case "success":
    case "positive":
    case "healthy":
      return colors.pos;
    case "info":
    case "medium":
      return colors.accent;
    default:
      return colors.textSecondary;
  }
}

function toneSoft(tone: string | undefined, colors: Palette): string {
  switch (tone) {
    case "critical":
    case "negative":
      return colors.negSoft;
    case "warning":
    case "high":
      return colors.warnSoft;
    case "success":
    case "positive":
    case "healthy":
      return colors.posSoft;
    case "info":
    case "medium":
      return colors.accentSoft;
    default:
      return colors.bgElevated;
  }
}

function ArtifactShell({
  icon,
  iconColor,
  iconBg,
  title,
  subtitle,
  badge,
  badgeColor,
  badgeBg,
  children,
}: {
  icon: React.ComponentProps<typeof Feather>["name"];
  iconColor: string;
  iconBg: string;
  title: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: string;
  badgeBg?: string;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <TonalCard style={styles.shell}>
      <View style={styles.shellHeader}>
        <View style={[styles.shellIconWrap, { backgroundColor: iconBg }]}>
          <Feather name={icon} size={15} color={iconColor} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.shellTitle, { color: colors.textPrimary }]} numberOfLines={2}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.shellSubtitle, { color: colors.textMuted }]} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {badge ? (
          <View style={[styles.badge, { backgroundColor: badgeBg ?? colors.bgElevated }]}>
            <Text style={[styles.badgeText, { color: badgeColor ?? colors.textSecondary }]}>
              {badge}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.shellBody}>{children}</View>
    </TonalCard>
  );
}

function MetricBlock({
  label,
  value,
  tone,
  note,
}: {
  label: string;
  value: string | number;
  tone?: string;
  note?: string;
}) {
  const { colors } = useTheme();
  const displayValue = value !== undefined && value !== null ? String(value) : "—";
  const fg = tone && tone !== "neutral" ? toneColor(tone, colors) : colors.textPrimary;
  return (
    <TonalSub style={styles.metricBlock}>
      <Text style={[styles.metricLabel, { color: colors.textMuted }]} numberOfLines={1}>
        {label || "—"}
      </Text>
      <Text style={[styles.metricValue, { color: fg }]} numberOfLines={2}>
        {displayValue}
      </Text>
      {note ? (
        <Text style={[styles.metricNote, { color: colors.textSecondary }]} numberOfLines={2}>
          {note}
        </Text>
      ) : null}
    </TonalSub>
  );
}

export function HealthCard({ title, status, summary, metrics, note }: AdvisorHealthCard) {
  const { colors } = useTheme();
  const fg = toneColor(status, colors);
  const bg = toneSoft(status, colors);
  return (
    <ArtifactShell
      icon="activity"
      iconColor={fg}
      iconBg={bg}
      title={title}
      subtitle={summary}
      badge={status}
      badgeColor={fg}
      badgeBg={bg}
    >
      <View style={styles.stackGap}>
        {metrics?.length ? (
          <View style={styles.metricGrid}>
            {metrics.map((metric, i) => (
              <MetricBlock key={`${metric.label}-${i}`} {...metric} />
            ))}
          </View>
        ) : null}
        {note ? <Text style={[styles.subtleText, { color: colors.textSecondary }]}>{note}</Text> : null}
      </View>
    </ArtifactShell>
  );
}

export function DualMetricCard({ left, right }: AdvisorDualMetric) {
  const { colors } = useTheme();
  return (
    <ArtifactShell
      icon="columns"
      iconColor={colors.accent}
      iconBg={colors.accentSoft}
      title="Key Comparison"
    >
      <View style={styles.metricGrid}>
        <MetricBlock {...left} />
        <MetricBlock {...right} />
      </View>
    </ArtifactShell>
  );
}

export function MetricsGrid({ title, metrics }: AdvisorMetricsGrid) {
  const { colors } = useTheme();
  const safeMetrics = Array.isArray(metrics) ? metrics : [];
  return (
    <ArtifactShell
      icon="grid"
      iconColor={colors.accent}
      iconBg={colors.accentSoft}
      title={title || "Snapshot"}
    >
      <View style={styles.metricGrid}>
        {safeMetrics.map((metric, i) => (
          <MetricBlock key={`${metric.label}-${i}`} {...metric} />
        ))}
      </View>
    </ArtifactShell>
  );
}

export function RiskList({ title, items }: AdvisorRiskList) {
  const { colors } = useTheme();
  const safeItems = Array.isArray(items) ? items : [];
  return (
    <ArtifactShell
      icon="shield"
      iconColor={colors.warn}
      iconBg={colors.warnSoft}
      title={title}
    >
      <View style={styles.stackGapSmall}>
        {safeItems.map((item, i) => {
          const fg = toneColor(item.severity || "warning", colors);
          const bg = toneSoft(item.severity || "warning", colors);
          return (
            <View key={`${item.title}-${i}`} style={[styles.itemCard, { backgroundColor: bg }]}>
              <View style={[styles.itemDot, { backgroundColor: fg }]} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{item.title || "—"}</Text>
                <Text style={[styles.subtleText, { color: colors.textSecondary }]}>{item.description || "—"}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </ArtifactShell>
  );
}

export function WarningCard({ title, content, severity }: AdvisorWarning) {
  const { colors } = useTheme();
  const fg = toneColor(severity || "warning", colors);
  const bg = toneSoft(severity || "warning", colors);
  return (
    <ArtifactShell
      icon="alert-triangle"
      iconColor={fg}
      iconBg={bg}
      title={title}
    >
      <View style={[styles.contentPanel, { backgroundColor: bg }]}>
        <Text style={[styles.bodyText, { color: colors.textPrimary }]}>{content}</Text>
      </View>
    </ArtifactShell>
  );
}

export function DirectiveCard({ title, content, priority }: AdvisorDirective) {
  const { colors } = useTheme();
  const fg = toneColor(priority || "info", colors);
  const bg = toneSoft(priority || "info", colors);
  return (
    <ArtifactShell
      icon="arrow-right-circle"
      iconColor={colors.accent}
      iconBg={colors.accentSoft}
      title={title}
      badge={priority ? `${priority}` : undefined}
      badgeColor={fg}
      badgeBg={bg}
    >
      <TonalSub style={styles.contentPanel}>
        <Text style={[styles.bodyText, { color: colors.textPrimary }]}>{content}</Text>
      </TonalSub>
    </ArtifactShell>
  );
}

export function RecommendationCard({ title, content, reasoning, nextStep, tone }: AdvisorRecommendation) {
  const { colors } = useTheme();
  const fg = toneColor(tone || "info", colors);
  const bg = toneSoft(tone || "info", colors);
  return (
    <ArtifactShell
      icon="compass"
      iconColor={fg}
      iconBg={bg}
      title={title}
    >
      <View style={styles.stackGapSmall}>
        <TonalSub style={styles.contentPanel}>
          <Text style={[styles.bodyText, { color: colors.textPrimary }]}>{content}</Text>
        </TonalSub>
        {reasoning ? (
          <Text style={[styles.subtleText, { color: colors.textSecondary }]}>{reasoning}</Text>
        ) : null}
        {nextStep ? (
          <View style={[styles.nextStepRow, { backgroundColor: colors.accentSoft }]}>
            <Feather name="corner-down-right" size={13} color={colors.accent} />
            <Text style={[styles.nextStepText, { color: colors.textPrimary }]}>{nextStep}</Text>
          </View>
        ) : null}
      </View>
    </ArtifactShell>
  );
}

export function GoalCard({
  title,
  progressPct,
  progressLabel,
  currentLabel,
  targetLabel,
  note,
}: AdvisorGoalCard) {
  const { colors } = useTheme();
  const progress = Math.max(0, Math.min(100, Math.round(progressPct ?? 0)));
  const fg = progressColor(progress, colors);

  return (
    <ArtifactShell
      icon="target"
      iconColor={fg}
      iconBg={progress < 35 ? colors.negSoft : progress < 75 ? colors.warnSoft : colors.posSoft}
      title={title}
      badge={progressLabel || `${progress}%`}
      badgeColor={fg}
      badgeBg={progress < 35 ? colors.negSoft : progress < 75 ? colors.warnSoft : colors.posSoft}
    >
      <View style={styles.stackGapSmall}>
        <View style={[styles.progressTrack, { backgroundColor: colors.bgElevated }]}>
          <View style={[styles.progressFill, { width: `${progress}%`, backgroundColor: fg }]} />
        </View>
        {(currentLabel || targetLabel) ? (
          <View style={styles.metricGrid}>
            {currentLabel ? <MetricBlock label="Saved" value={currentLabel} /> : null}
            {targetLabel ? <MetricBlock label="Target" value={targetLabel} /> : null}
          </View>
        ) : null}
        {note ? <Text style={[styles.subtleText, { color: colors.textSecondary }]}>{note}</Text> : null}
      </View>
    </ArtifactShell>
  );
}

export function GoalTimeline({ title, items }: AdvisorGoalTimeline) {
  const { colors } = useTheme();
  const safeItems = Array.isArray(items) ? items : [];
  return (
    <ArtifactShell
      icon="calendar"
      iconColor={colors.accent}
      iconBg={colors.accentSoft}
      title={title}
    >
      <View style={styles.stackGapSmall}>
        {safeItems.map((item, index) => (
          <View key={`${item.label}-${index}`} style={styles.timelineRow}>
            <View style={styles.timelineRailWrap}>
              <View style={[styles.timelineDot, { backgroundColor: toneColor(item.status || "info", colors) }]} />
              {index < safeItems.length - 1 ? (
                <View style={[styles.timelineRail, { backgroundColor: colors.dividerStrong }]} />
              ) : null}
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingBottom: 6 }}>
              <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{item.label || "—"}</Text>
              {item.date ? (
                <Text style={[styles.timelineDate, { color: colors.textMuted }]}>{item.date}</Text>
              ) : null}
              {item.note ? (
                <Text style={[styles.subtleText, { color: colors.textSecondary }]}>{item.note}</Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </ArtifactShell>
  );
}

export function ComparisonTable({ title, columns, rows }: AdvisorComparisonTable) {
  const { colors } = useTheme();
  const safeCols = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const itemColWidth = safeCols.length <= 2 ? 132 : 120;
  const dataColWidth = safeCols.length <= 2 ? 128 : 112;

  return (
    <ArtifactShell
      icon="list"
      iconColor={colors.accent}
      iconBg={colors.accentSoft}
      title={title}
    >
      <View style={styles.stackGapSmall}>
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          onTouchStart={beginHorizontalScroll}
          onTouchEnd={endHorizontalScroll}
          onTouchCancel={endHorizontalScroll}
          onScrollBeginDrag={beginHorizontalScroll}
          onScrollEndDrag={endHorizontalScroll}
          onMomentumScrollEnd={endHorizontalScroll}
          onScroll={(event) =>
            updateHorizontalScroll(
              event.nativeEvent.contentOffset.x,
              event.nativeEvent.layoutMeasurement.width,
              event.nativeEvent.contentSize.width,
            )
          }
          scrollEventThrottle={16}
          contentContainerStyle={{ minWidth: "100%" }}
        >
          <View style={[styles.tableContainer, { backgroundColor: colors.bgElevated }]}>
            <View style={[styles.tableHeaderRow, { borderBottomColor: colors.dividerStrong }]}>
              <View style={[styles.tableCellWrap, { width: itemColWidth }]}>
                <Text style={[styles.tableHeaderCell, { color: colors.textMuted }]} numberOfLines={2}>
                  Item
                </Text>
              </View>
              {safeCols.map((column, i) => (
                <View key={`col-${i}`} style={[styles.tableCellWrap, { width: dataColWidth }]}>
                  <Text style={[styles.tableHeaderCell, { color: colors.textMuted }]} numberOfLines={2}>
                    {column}
                  </Text>
                </View>
              ))}
            </View>
            {safeRows.map((row, rowIdx) => {
              const safeValues = Array.isArray(row.values) ? row.values : [];
              const paddedValues = Array.from({ length: safeCols.length }, (_, i) =>
                safeValues[i] !== undefined && safeValues[i] !== null && safeValues[i] !== ""
                  ? String(safeValues[i])
                  : "—",
              );
              const isLast = rowIdx === safeRows.length - 1;
              return (
                <View
                  key={`row-${rowIdx}`}
                  style={[
                    styles.tableRow,
                    !isLast ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider } : null,
                  ]}
                >
                  <View style={[styles.tableCellWrap, { width: itemColWidth }]}>
                    <Text style={[styles.tableCell, { color: colors.textPrimary, fontWeight: "600" }]}>
                      {row.label || "—"}
                    </Text>
                  </View>
                  {paddedValues.map((value, colIdx) => (
                    <View key={`${rowIdx}-${colIdx}`} style={[styles.tableCellWrap, { width: dataColWidth }]}>
                      <Text style={[styles.tableCell, { color: colors.textSecondary, fontVariant: ["tabular-nums"] }]}>
                        {value}
                      </Text>
                    </View>
                  ))}
                </View>
              );
            })}
          </View>
        </ScrollView>
        {safeCols.length >= 3 ? (
          <Text style={[styles.scrollHint, { color: colors.textMuted }]}>Swipe to compare all columns →</Text>
        ) : null}
      </View>
    </ArtifactShell>
  );
}

export function PriorityCard({ title, priority, summary, reasons }: AdvisorPriorityCard) {
  const { colors } = useTheme();
  const fg = toneColor(priority, colors);
  const bg = toneSoft(priority, colors);
  return (
    <ArtifactShell
      icon="flag"
      iconColor={fg}
      iconBg={bg}
      title={title}
      badge={priority}
      badgeColor={fg}
      badgeBg={bg}
    >
      <View style={styles.stackGapSmall}>
        <TonalSub style={styles.contentPanel}>
          <Text style={[styles.bodyText, { color: colors.textPrimary }]}>{summary}</Text>
        </TonalSub>
        {reasons?.length ? (
          <View style={styles.stackGapTiny}>
            {reasons.map((reason, idx) => (
              <View key={`${reason}-${idx}`} style={styles.reasonRow}>
                <Feather name="check" size={13} color={colors.pos} />
                <Text style={[styles.subtleText, { color: colors.textSecondary, flex: 1 }]}>{reason}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </ArtifactShell>
  );
}

export function DecisionSummaryCard({
  title,
  decision,
  recommendation,
  tradeoffs,
  nextStep,
}: AdvisorDecisionSummary) {
  const { colors } = useTheme();
  return (
    <ArtifactShell
      icon="check-square"
      iconColor={colors.pos}
      iconBg={colors.posSoft}
      title={title}
    >
      <View style={styles.stackGapSmall}>
        <TonalSub style={styles.contentPanel}>
          <Text style={[styles.smallEyebrow, { color: colors.textMuted }]}>Decision</Text>
          <Text style={[styles.bodyText, { color: colors.textPrimary, fontWeight: "600" }]}>{decision}</Text>
        </TonalSub>
        <TonalSub style={styles.contentPanel}>
          <Text style={[styles.smallEyebrow, { color: colors.textMuted }]}>Recommendation</Text>
          <Text style={[styles.bodyText, { color: colors.textSecondary }]}>{recommendation}</Text>
        </TonalSub>
        {tradeoffs?.length ? (
          <View style={styles.stackGapTiny}>
            {tradeoffs.map((tradeoff, i) => (
              <Text key={`${tradeoff}-${i}`} style={[styles.subtleText, { color: colors.textMuted }]}>
                • {tradeoff}
              </Text>
            ))}
          </View>
        ) : null}
        {nextStep ? (
          <View style={[styles.nextStepRow, { backgroundColor: colors.accentSoft }]}>
            <Feather name="arrow-right" size={13} color={colors.accent} />
            <Text style={[styles.nextStepText, { color: colors.textPrimary }]}>{nextStep}</Text>
          </View>
        ) : null}
      </View>
    </ArtifactShell>
  );
}

export function FormCard({
  title,
  description,
  questions,
  submitLabel,
  onSubmitForm,
}: AdvisorForm & { onSubmitForm?: (msg: string) => void }) {
  const { colors } = useTheme();
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = () => {
    if (!onSubmitForm || submitted) return;
    setSubmitted(true);
    const lines = [`I have filled out the form "${title}":`];
    questions.forEach((q) => {
      const ans = answers[q.id];
      const ansStr = q.type === "boolean" ? (ans ? "Yes" : "No") : ans !== undefined && ans !== "" ? String(ans) : "(No answer)";
      lines.push(`- **${q.label}**: ${ansStr}`);
    });
    onSubmitForm(lines.join("\n"));
  };

  return (
    <ArtifactShell
      icon="edit-3"
      iconColor={colors.accent}
      iconBg={colors.accentSoft}
      title={title}
      subtitle={description}
    >
      <View style={styles.stackGap}>
        {questions.map((q) => (
          <View key={q.id} style={{ gap: 6 }}>
            <Text style={[styles.formQuestionLabel, { color: colors.textPrimary }]}>{q.label}</Text>
            {(q.type === "text" || q.type === "number") ? (
              <TextInput
                style={[styles.formInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
                placeholder={q.placeholder || "Your answer..."}
                placeholderTextColor={colors.textMuted}
                value={
                  q.type === "number"
                    ? formatIndianAmountInput(String(answers[q.id] || ""))
                    : String(answers[q.id] || "")
                }
                onChangeText={(text) =>
                  setAnswers((prev) => ({
                    ...prev,
                    [q.id]: q.type === "number" ? parseIndianAmountInput(text) : text,
                  }))
                }
                editable={!submitted}
                keyboardType={q.type === "number" ? "numeric" : "default"}
              />
            ) : null}

            {q.type === "boolean" ? (
              <View style={styles.formSwitchRow}>
                <Text style={[styles.subtleText, { color: colors.textSecondary }]}>
                  {answers[q.id] ? "Yes" : "No"}
                </Text>
                <NorthSwitch
                  value={Boolean(answers[q.id])}
                  onValueChange={(val) => setAnswers((prev) => ({ ...prev, [q.id]: val }))}
                  disabled={submitted}
                />
              </View>
            ) : null}

            {q.type === "select" && q.options ? (
              <View style={styles.formSelectGroup}>
                {q.options.map((opt) => {
                  const isSelected = answers[q.id] === opt;
                  return (
                    <Pressable
                      key={opt}
                      disabled={submitted}
                      onPress={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                      style={[
                        styles.formSelectOption,
                        {
                          backgroundColor: isSelected ? colors.accentContainer : colors.bgElevated,
                          opacity: submitted && !isSelected ? 0.45 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: isSelected ? colors.accentContainerText : colors.textSecondary,
                          fontFamily: "Inter",
                          fontSize: 12,
                          fontWeight: isSelected ? "600" : "500",
                        }}
                      >
                        {opt}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
        ))}

        {!submitted ? (
          <Pressable
            onPress={handleSubmit}
            style={({ pressed }) => [
              styles.ctaBtn,
              { backgroundColor: colors.ctaBg, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={[styles.ctaBtnText, { color: colors.ctaText }]}>
              {submitLabel || "Submit Answers"}
            </Text>
          </Pressable>
        ) : (
          <View style={[styles.statusBanner, { backgroundColor: colors.posSoft }]}>
            <Feather name="check-circle" size={14} color={colors.pos} />
            <Text style={{ color: colors.pos, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
              Answers submitted
            </Text>
          </View>
        )}
      </View>
    </ArtifactShell>
  );
}

export function TextCard({ content }: AdvisorText) {
  const { colors } = useTheme();
  const mdStyles = useMemo(
    () => ({
      body: { color: colors.textPrimary, fontSize: 13.5, lineHeight: 20, fontFamily: "Inter" },
      strong: { color: colors.textPrimary, fontWeight: "700" as const },
      paragraph: { marginTop: 0, marginBottom: 8 },
      bullet_list: { marginTop: 4, marginBottom: 6 },
      bullet_list_icon: { color: colors.accent },
      ordered_list: { marginTop: 4, marginBottom: 6 },
      list_item: { color: colors.textPrimary, marginBottom: 3 },
      code_inline: { backgroundColor: colors.bgElevated, color: colors.accent, borderRadius: 4, paddingHorizontal: 4 },
    }),
    [colors],
  );
  return (
    <View style={styles.textArtifact}>
      <Markdown style={mdStyles}>{content}</Markdown>
    </View>
  );
}

export function ActionConfirmationCard({
  artifact,
  onAction,
}: {
  artifact: AdvisorActionConfirmation;
  onAction?: (text: string) => void;
}) {
  const { colors } = useTheme();
  const [resolution, setResolution] = useState<"confirmed" | "cancelled" | null>(null);

  const handle = (choice: "confirmed" | "cancelled") => {
    if (resolution) return;
    setResolution(choice);
    if (choice === "confirmed") onAction?.(artifact.actionCommand);
    else onAction?.("No, cancel the action.");
  };

  return (
    <ArtifactShell
      icon="shield"
      iconColor={colors.warn}
      iconBg={colors.warnSoft}
      title={artifact.title}
      badge={resolution ? (resolution === "confirmed" ? "sent" : "cancelled") : "confirm"}
      badgeColor={resolution === "confirmed" ? colors.pos : resolution === "cancelled" ? colors.textMuted : colors.warn}
      badgeBg={resolution === "confirmed" ? colors.posSoft : resolution === "cancelled" ? colors.bgElevated : colors.warnSoft}
    >
      <View style={styles.stackGap}>
        <TonalSub style={styles.contentPanel}>
          <Text style={[styles.bodyText, { color: colors.textPrimary }]}>{artifact.message}</Text>
        </TonalSub>
        {!resolution ? (
          <View style={styles.twoBtnRow}>
            <Pressable
              onPress={() => handle("cancelled")}
              style={({ pressed }) => [
                styles.secBtn,
                { backgroundColor: colors.bgElevated, opacity: pressed ? 0.78 : 1 },
              ]}
            >
              <Text style={[styles.secBtnText, { color: colors.textSecondary }]}>
                {artifact.cancelLabel || "Cancel"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handle("confirmed")}
              style={({ pressed }) => [
                styles.ctaBtn,
                { flex: 1.3, backgroundColor: colors.ctaBg, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={[styles.ctaBtnText, { color: colors.ctaText }]}>
                {artifact.actionLabel || "Confirm"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View
            style={[
              styles.statusBanner,
              { backgroundColor: resolution === "confirmed" ? colors.posSoft : colors.bgElevated },
            ]}
          >
            <Feather
              name={resolution === "confirmed" ? "check-circle" : "x-circle"}
              size={14}
              color={resolution === "confirmed" ? colors.pos : colors.textMuted}
            />
            <Text
              style={{
                color: resolution === "confirmed" ? colors.pos : colors.textMuted,
                fontFamily: "Inter",
                fontSize: 12,
                fontWeight: "600",
              }}
            >
              {resolution === "confirmed" ? "Confirmation sent" : "Action cancelled"}
            </Text>
          </View>
        )}
      </View>
    </ArtifactShell>
  );
}

export function SuggestedActionCard({
  artifact,
  onAction,
}: {
  artifact: AdvisorSuggestedAction;
  onAction?: (text: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => onAction?.(artifact.actionCommand)}
      style={({ pressed }) => [
        styles.suggestedCard,
        { backgroundColor: colors.bgSurface, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <View style={[styles.shellIconWrap, { backgroundColor: colors.accentSoft }]}>
        <Feather name="zap" size={14} color={colors.accent} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={[styles.itemTitle, { color: colors.textPrimary }]} numberOfLines={1}>
          {artifact.label}
        </Text>
        <Text style={[styles.subtleText, { color: colors.textMuted }]} numberOfLines={2}>
          {artifact.message}
        </Text>
      </View>
      <Feather name="arrow-right" size={16} color={colors.accent} />
    </Pressable>
  );
}

export default function ArtifactRenderer({
  artifacts,
  onSubmitForm,
  onAction,
}: {
  artifacts: AdvisorArtifact[];
  onSubmitForm?: (msg: string) => void;
  onAction?: (msg: string) => void;
}) {
  const handler = onAction || onSubmitForm;
  return (
    <View style={styles.rendererStack}>
      {artifacts.map((artifact, index) => {
        const key = `${artifact.type}-${index}`;
        switch (artifact.type) {
          case "healthCard":
            return <HealthCard key={key} {...artifact} />;
          case "dualMetric":
            return <DualMetricCard key={key} {...artifact} />;
          case "metricsGrid":
            return <MetricsGrid key={key} {...artifact} />;
          case "riskList":
            return <RiskList key={key} {...artifact} />;
          case "warning":
            return <WarningCard key={key} {...artifact} />;
          case "directive":
            return <DirectiveCard key={key} {...artifact} />;
          case "recommendation":
            return <RecommendationCard key={key} {...artifact} />;
          case "goalCard":
            return <GoalCard key={key} {...artifact} />;
          case "goalTimeline":
            return <GoalTimeline key={key} {...artifact} />;
          case "comparisonTable":
            return <ComparisonTable key={key} {...artifact} />;
          case "priorityCard":
            return <PriorityCard key={key} {...artifact} />;
          case "decisionSummary":
            return <DecisionSummaryCard key={key} {...artifact} />;
          case "form":
            return <FormCard key={key} {...artifact} onSubmitForm={onSubmitForm || handler} />;
          case "text":
            return <TextCard key={key} {...artifact} />;
          case "actionConfirmation":
            return <ActionConfirmationCard key={key} artifact={artifact} onAction={handler} />;
          case "suggestedAction":
            return <SuggestedActionCard key={key} artifact={artifact} onAction={handler} />;
          default:
            return null;
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rendererStack: { gap: 10 },
  textArtifact: { paddingHorizontal: 2 },
  shell: { padding: 15, gap: 12, borderRadius: 20 },
  shellHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  shellIconWrap: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  shellTitle: { fontFamily: "Hanken Grotesk", fontSize: 14, fontWeight: "600" },
  shellSubtitle: { fontFamily: "Inter", fontSize: 11.5, marginTop: 1, lineHeight: 16 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontFamily: "Inter", fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  shellBody: { gap: 10 },
  stackGap: { gap: 10 },
  stackGapSmall: { gap: 8 },
  stackGapTiny: { gap: 5 },
  bodyText: { fontFamily: "Inter", fontSize: 13, lineHeight: 19 },
  subtleText: { fontFamily: "Inter", fontSize: 12, lineHeight: 17 },
  smallEyebrow: { fontFamily: "Inter", fontSize: 10, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 3 },
  metricGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  metricBlock: { flexBasis: "47%", flexGrow: 1, minWidth: 120, padding: 12, gap: 2, borderRadius: 14 },
  metricLabel: { fontFamily: "Inter", fontSize: 10.5, fontWeight: "500" },
  metricValue: { fontFamily: "Inter", fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] },
  metricNote: { fontFamily: "Inter", fontSize: 11, marginTop: 2 },
  itemCard: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12, borderRadius: 14 },
  itemDot: { width: 7, height: 7, borderRadius: 4, marginTop: 6 },
  itemTitle: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  contentPanel: { padding: 12, borderRadius: 14 },
  nextStepRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12 },
  nextStepText: { flex: 1, fontFamily: "Inter", fontSize: 12, fontWeight: "500", lineHeight: 17 },
  progressTrack: { height: 6, borderRadius: 3, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 3 },
  timelineRow: { flexDirection: "row", gap: 10 },
  timelineRailWrap: { width: 12, alignItems: "center" },
  timelineDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  timelineRail: { width: 1.5, flex: 1, marginTop: 4 },
  timelineDate: { fontFamily: "Inter", fontSize: 10.5, fontWeight: "600", marginTop: 1 },
  tableContainer: { borderRadius: 14, overflow: "hidden" },
  tableHeaderRow: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 9 },
  tableRow: { flexDirection: "row", paddingVertical: 9 },
  tableCellWrap: { paddingHorizontal: 10, justifyContent: "center" },
  tableHeaderCell: { fontFamily: "Inter", fontSize: 10.5, fontWeight: "600" },
  tableCell: { fontFamily: "Inter", fontSize: 12, lineHeight: 17 },
  scrollHint: { fontFamily: "Inter", fontSize: 10.5, textAlign: "right" },
  reasonRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  formQuestionLabel: { fontFamily: "Inter", fontSize: 12.5, fontWeight: "600" },
  formInput: { height: 44, borderRadius: 14, paddingHorizontal: 13, fontFamily: "Inter", fontSize: 13 },
  formSwitchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  formSelectGroup: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  formSelectOption: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  twoBtnRow: { flexDirection: "row", gap: 8 },
  ctaBtn: { height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  ctaBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  secBtn: { flex: 1, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  secBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  statusBanner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 38, borderRadius: 19 },
  suggestedCard: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderRadius: 18 },
});

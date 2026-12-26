import React, { useState, useMemo, useEffect, useRef } from "react";
import { View, Text, StyleSheet, Modal, Pressable, ScrollView, Animated } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useTheme } from "../providers/ThemeProvider";

export function toDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function parseDateKey(value?: string | null) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fullDateLabel(value?: string | null) {
  const date = parseDateKey(value);
  if (!date) return "Select date";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function monthTitle(date: Date) {
  return new Intl.DateTimeFormat("en-US", { month: "long" }).format(date);
}

function buildCalendarDays(monthDate: Date) {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const start = new Date(year, month, 1 - firstOfMonth.getDay());

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    return {
      key: toDateKey(date),
      day: date.getDate(),
      inMonth: date.getMonth() === month,
    };
  });
}

export function compareDateKeys(a?: string | null, b?: string | null) {
  if (!a || !b) return 0;
  return a.localeCompare(b);
}

type ViewMode = "calendar" | "month" | "year";

export function DatePickerModal({
  visible,
  initialDate,
  onClose,
  onSelect,
  disablePast = false,
  disableFuture = false,
  withTime = false,
  initialHour = "12",
  initialMinute = "00",
  hideYear = false,
}: {
  visible: boolean;
  initialDate?: string | null;
  onClose: () => void;
  onSelect: (dateKey: string, hour?: string, minute?: string) => void;
  disablePast?: boolean;
  disableFuture?: boolean;
  withTime?: boolean;
  initialHour?: string;
  initialMinute?: string;
  hideYear?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const todayKey = toDateKey(new Date());
  const [dateDraft, setDateDraft] = useState(initialDate || todayKey);
  const [dateMonth, setDateMonth] = useState(() => {
    const date = parseDateKey(initialDate) || new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const [viewMode, setViewMode] = useState<ViewMode>("calendar");
  const [hourDraft, setHourDraft] = useState(initialHour);
  const [minuteDraft, setMinuteDraft] = useState(initialMinute);

  const hourOptions = useMemo(() => {
    let maxHour = 23;
    if (disableFuture && dateDraft === todayKey) {
      maxHour = new Date().getHours();
    }
    return Array.from({ length: maxHour + 1 }, (_, i) => String(i).padStart(2, "0"));
  }, [disableFuture, dateDraft, todayKey]);

  const minuteOptions = useMemo(() => {
    let maxMinute = 59;
    if (disableFuture && dateDraft === todayKey && parseInt(hourDraft, 10) === new Date().getHours()) {
      maxMinute = new Date().getMinutes();
    }
    return Array.from({ length: maxMinute + 1 }, (_, i) => String(i).padStart(2, "0"));
  }, [disableFuture, dateDraft, hourDraft, todayKey]);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      const d = initialDate || todayKey;
      setDateDraft(d);
      const parsed = parseDateKey(d) || new Date();
      setDateMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
      setViewMode("calendar");
      setHourDraft(initialHour);
      setMinuteDraft(initialMinute);
    }
  }

  const handleSelectDay = (dayKey: string) => {
    setDateDraft(dayKey);
    if (disableFuture && dayKey === todayKey) {
      const nowH = new Date().getHours();
      const nowM = new Date().getMinutes();
      const curH = parseInt(hourDraft, 10);
      const curM = parseInt(minuteDraft, 10);
      if (curH > nowH) {
        setHourDraft(String(nowH).padStart(2, "0"));
        setMinuteDraft(String(nowM).padStart(2, "0"));
      } else if (curH === nowH && curM > nowM) {
        setMinuteDraft(String(nowM).padStart(2, "0"));
      }
    }
  };

  const calendarDays = useMemo(() => buildCalendarDays(dateMonth), [dateMonth]);

  function applyDate() {
    if (withTime) onSelect(dateDraft, hourDraft, minuteDraft);
    else onSelect(dateDraft);
    onClose();
  }

  function formatTimeLabel(h: string, m: string) {
    const hh = parseInt(h, 10);
    const ampm = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 || 12;
    return `${h12}:${m} ${ampm}`;
  }

  const renderMonths = () => {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return (
      <View style={styles.grid}>
        {months.map((m, i) => {
          const active = dateMonth.getMonth() === i;
          return (
            <Pressable
              key={m}
              style={styles.gridCell}
              onPress={() => {
                setDateMonth(new Date(dateMonth.getFullYear(), i, 1));
                setViewMode("calendar");
              }}
            >
              <Text
                style={[
                  styles.gridCellText,
                  { color: active ? colors.accent : colors.textPrimary, fontWeight: active ? "700" : "500" },
                ]}
              >
                {m}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  };

  const renderYears = () => {
    const currentYear = new Date().getFullYear();
    const years = Array.from({ length: 150 }, (_, i) => currentYear - 100 + i).reverse();
    return (
      <ScrollView style={{ maxHeight: 280 }} indicatorStyle={isDark ? "white" : "black"}>
        <View style={styles.grid}>
          {years.map((y) => {
            const active = dateMonth.getFullYear() === y;
            return (
              <Pressable
                key={y}
                style={styles.gridCell}
                onPress={() => {
                  setDateMonth(new Date(y, dateMonth.getMonth(), 1));
                  setViewMode("calendar");
                }}
              >
                <Text
                  style={[
                    styles.gridCellText,
                    { color: active ? colors.accent : colors.textPrimary, fontWeight: active ? "700" : "500" },
                  ]}
                >
                  {y}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={[styles.overlay, { backgroundColor: colors.backdrop }]} edges={["top", "bottom"]}>
        <View style={[styles.card, { backgroundColor: colors.bgSurface }]}>
          <View style={[styles.header, { borderBottomColor: colors.divider }]}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>Select Date</Text>
            <Pressable
              onPress={onClose}
              style={[styles.closeButton, { backgroundColor: colors.bgElevated }]}
            >
              <Feather name="x" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.content}>
            <View style={[styles.summaryCard, { backgroundColor: colors.bgElevated }]}>
              <View>
                <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>SELECTED DATE</Text>
                <Text style={[styles.summaryValue, { color: colors.textPrimary }]}>
                  {hideYear
                    ? (() => {
                        const d = parseDateKey(dateDraft);
                        return d
                          ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(d)
                          : "Select date";
                      })()
                    : fullDateLabel(dateDraft)}
                </Text>
              </View>
              {withTime ? (
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>TIME</Text>
                  <Text style={[styles.summaryValue, { color: colors.accent }]}>
                    {formatTimeLabel(hourDraft, minuteDraft)}
                  </Text>
                </View>
              ) : (
                <Feather name="calendar" size={20} color={colors.accent} />
              )}
            </View>

            <View style={styles.calendarHeader}>
              <Pressable
                onPress={() => setDateMonth((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))}
                style={[styles.navBtn, { backgroundColor: colors.bgElevated }]}
              >
                <Feather name="chevron-left" size={18} color={colors.textPrimary} />
              </Pressable>
              <View style={styles.navCenter}>
                <Pressable onPress={() => setViewMode(viewMode === "month" ? "calendar" : "month")}>
                  <Text style={[styles.navCenterText, { color: colors.textPrimary }]}>
                    {monthTitle(dateMonth)}
                  </Text>
                </Pressable>
                {!hideYear ? (
                  <Pressable onPress={() => setViewMode(viewMode === "year" ? "calendar" : "year")}>
                    <Text style={[styles.navCenterText, { color: colors.accent }]}>
                      {dateMonth.getFullYear()}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <Pressable
                onPress={() => setDateMonth((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))}
                style={[styles.navBtn, { backgroundColor: colors.bgElevated }]}
              >
                <Feather name="chevron-right" size={18} color={colors.textPrimary} />
              </Pressable>
            </View>

            {viewMode === "calendar" && (
              <>
                <View style={styles.weekdayGrid}>
                  {["S", "M", "T", "W", "T", "F", "S"].map((day, idx) => (
                    <Text key={`${day}-${idx}`} style={[styles.weekdayText, { color: colors.textMuted }]}>
                      {day}
                    </Text>
                  ))}
                </View>
                <View style={styles.dateGrid}>
                  {calendarDays.map((day) => {
                    const selected = day.key === dateDraft;
                    let disabled = false;
                    if (disablePast && compareDateKeys(day.key, todayKey) < 0) disabled = true;
                    if (disableFuture && compareDateKeys(day.key, todayKey) > 0) disabled = true;
                    return (
                      <Pressable
                        key={day.key}
                        disabled={disabled}
                        onPress={() => handleSelectDay(day.key)}
                        style={[
                          styles.dateCell,
                          selected ? { backgroundColor: colors.ctaBg } : null,
                          disabled ? { opacity: 0.3 } : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dateCellText,
                            {
                              color: selected
                                ? colors.ctaText
                                : !day.inMonth || disabled
                                  ? colors.textMuted
                                  : colors.textPrimary,
                              fontWeight: selected ? "700" : "400",
                            },
                          ]}
                        >
                          {day.day}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {withTime && (
                  <View style={[styles.timePickerShell, { borderTopColor: colors.divider }]}>
                    <View style={styles.timePickerHeader}>
                      <Text style={[styles.timePickerLabel, { color: colors.textMuted }]}>Hour</Text>
                      <Text style={[styles.timePickerLabel, { color: colors.textMuted }]}>Minute</Text>
                    </View>
                    <View style={[styles.timePickerBox, { backgroundColor: colors.bgElevated }]}>
                      <View
                        style={[
                          styles.timeHighlight,
                          {
                            backgroundColor: colors.accentSoft,
                            borderColor: colors.dividerStrong,
                          },
                        ]}
                      />
                      <TimeColumn label="Hour" values={hourOptions} value={hourDraft} onChange={setHourDraft} />
                      <Text style={[styles.timeColon, { color: colors.textPrimary }]}>:</Text>
                      <TimeColumn label="Minute" values={minuteOptions} value={minuteDraft} onChange={setMinuteDraft} />
                    </View>
                  </View>
                )}
              </>
            )}

            {viewMode === "month" && renderMonths()}
            {viewMode === "year" && renderYears()}
          </View>

          <View style={[styles.footer, { borderTopColor: colors.divider }]}>
            <Pressable style={[styles.cancelButton, { backgroundColor: colors.bgElevated }]} onPress={onClose}>
              <Text style={[styles.cancelText, { color: colors.textSecondary }]}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.primaryButton, { backgroundColor: colors.ctaBg }]} onPress={applyDate}>
              <Text style={[styles.primaryText, { color: colors.ctaText }]}>Set Date</Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, padding: 16, justifyContent: "center" },
  card: { borderRadius: 28, overflow: "hidden" },
  header: { minHeight: 58, paddingHorizontal: 20, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: "Hanken Grotesk", fontSize: 17, fontWeight: "600" },
  closeButton: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, gap: 12 },
  summaryCard: { borderRadius: 16, padding: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  summaryLabel: { fontFamily: "Inter", fontSize: 10, fontWeight: "600", letterSpacing: 0.6 },
  summaryValue: { fontFamily: "Inter", fontSize: 15, fontWeight: "600", marginTop: 2, fontVariant: ["tabular-nums"] },
  calendarHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  navBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  navCenter: { flexDirection: "row", gap: 10 },
  navCenterText: { fontFamily: "Hanken Grotesk", fontSize: 15, fontWeight: "600" },
  weekdayGrid: { flexDirection: "row" },
  weekdayText: { width: "14.2857%", textAlign: "center", fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  dateGrid: { flexDirection: "row", flexWrap: "wrap" },
  dateCell: { width: "14.2857%", height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  dateCellText: { fontFamily: "Inter", fontSize: 13, fontVariant: ["tabular-nums"] },
  timePickerShell: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  timePickerHeader: { width: 180, alignSelf: "center", flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 10, marginBottom: 6 },
  timePickerLabel: { fontFamily: "Inter", fontSize: 10, fontWeight: "600", textTransform: "uppercase" },
  timePickerBox: { height: 132, borderRadius: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 16, overflow: "hidden" },
  timeHighlight: { position: "absolute", top: 44, height: 44, left: 0, right: 0, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  timeColon: { fontFamily: "Hanken Grotesk", fontSize: 22, fontWeight: "700" },
  timeColumn: { height: 132, width: 64 },
  timeColumnContent: { paddingVertical: 44, alignItems: "center" },
  timeValueButton: { width: 64, alignItems: "center", justifyContent: "center" },
  timeValue: { fontFamily: "Inter", fontSize: 20, textAlign: "center", fontVariant: ["tabular-nums"] },
  footer: { padding: 14, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: "row", gap: 10 },
  cancelButton: { flex: 1, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  cancelText: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  primaryButton: { flex: 1, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", paddingTop: 6 },
  gridCell: { width: "25%", height: 46, alignItems: "center", justifyContent: "center" },
  gridCellText: { fontFamily: "Inter", fontSize: 14 },
});

function TimeColumn({ label, values, value, onChange }: { label: string; values: string[]; value: string; onChange: (value: string) => void }) {
  const { colors } = useTheme();
  const scrollRef = useRef<ScrollView>(null);
  const selectedIndex = Math.max(0, values.indexOf(value));
  const isInteracting = useRef(false);
  const activeIndexRef = useRef(selectedIndex);
  const itemHeight = 44;
  const [scrollY] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (isInteracting.current) return;
    activeIndexRef.current = selectedIndex;
    scrollY.setValue(selectedIndex * itemHeight);
    const frame = requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: selectedIndex * itemHeight, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollY, selectedIndex]);

  const selectNearest = (offsetY: number, commit = true) => {
    const nextIndex = Math.max(0, Math.min(values.length - 1, Math.round(offsetY / itemHeight)));
    if (nextIndex !== activeIndexRef.current) {
      activeIndexRef.current = nextIndex;
      if (commit) onChange(values[nextIndex]);
    }
  };

  return (
    <Animated.ScrollView
      ref={scrollRef}
      accessibilityLabel={label}
      style={styles.timeColumn}
      contentContainerStyle={styles.timeColumnContent}
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled
      snapToInterval={itemHeight}
      decelerationRate="fast"
      onScrollBeginDrag={() => { isInteracting.current = true; }}
      onScroll={(event) => {
        const offsetY = event.nativeEvent.contentOffset.y;
        scrollY.setValue(offsetY);
        selectNearest(offsetY, true);
      }}
      onMomentumScrollEnd={(event) => {
        selectNearest(event.nativeEvent.contentOffset.y);
        isInteracting.current = false;
      }}
      onScrollEndDrag={(event) => {
        selectNearest(event.nativeEvent.contentOffset.y);
        if (!event.nativeEvent.velocity || Math.abs(event.nativeEvent.velocity.y) < 0.1) {
          isInteracting.current = false;
        }
      }}
      scrollEventThrottle={16}
    >
      {values.map((item, index) => {
        const center = index * itemHeight;
        const inputRange = [center - itemHeight * 2, center - itemHeight, center, center + itemHeight, center + itemHeight * 2];
        const scale = scrollY.interpolate({ inputRange, outputRange: [0.82, 0.96, 1.24, 0.96, 0.82], extrapolate: "clamp" });
        const opacity = scrollY.interpolate({ inputRange, outputRange: [0.28, 0.62, 1, 0.62, 0.28], extrapolate: "clamp" });

        return (
          <Pressable key={item} onPress={() => onChange(item)} style={[styles.timeValueButton, { height: itemHeight }]}>
            <Animated.Text style={[styles.timeValue, { color: colors.textPrimary, opacity, transform: [{ scale }] }]}>
              {item}
            </Animated.Text>
          </Pressable>
        );
      })}
    </Animated.ScrollView>
  );
}

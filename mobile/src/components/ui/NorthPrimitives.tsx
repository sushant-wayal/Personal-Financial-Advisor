import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useTheme } from "../../providers/ThemeProvider";
import { formatCurrencyAmount, getCurrencySymbol, getGlobalCurrencyCode } from "../../providers/CurrencyProvider";

// ─── Currency Formatting Helpers ──────────────────────────────────────────────

export function formatCompactINR(num: number, currencyCode = getGlobalCurrencyCode()): string {
  const value = Number(num || 0);
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const sym = getCurrencySymbol(currencyCode);
  if (abs >= 10000000) return `${sign}${sym}${(abs / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `${sign}${sym}${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}${sym}${(abs / 1000).toFixed(1)}k`;
  return formatCurrencyAmount(value, currencyCode, 0);
}

export function formatSplitAmount(num: number, currencyCode = getGlobalCurrencyCode()): { prefix: string; digits: string } {
  const value = Number(num || 0);
  const sign = value < 0 ? "-" : "";
  const sym = getCurrencySymbol(currencyCode);
  const formatted = formatCurrencyAmount(Math.abs(value), currencyCode, 0);
  const digits = formatted.startsWith(sym) ? formatted.slice(sym.length) : formatted;
  return { prefix: `${sign}${sym}`, digits };
}

export function progressColor(
  pct: number,
  colors: { neg: string; warn: string; pos: string },
): string {
  if (pct < 35) return colors.neg;
  if (pct < 75) return colors.warn;
  return colors.pos;
}

export function progressSoftColor(
  pct: number,
  colors: { negSoft: string; warnSoft: string; posSoft: string },
): string {
  if (pct < 35) return colors.negSoft;
  if (pct < 75) return colors.warnSoft;
  return colors.posSoft;
}

// ─── Spark Icon (Gemini-style 4-point star) ───────────────────────────────────

export function SparkIcon({ size = 17 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Defs>
        <LinearGradient id="northSparkGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#4285F4" />
          <Stop offset="52%" stopColor="#9B72CB" />
          <Stop offset="100%" stopColor="#D96570" />
        </LinearGradient>
      </Defs>
      <Path
        d="M12 2C12.3 7.5 16.5 11.7 22 12C16.5 12.3 12.3 16.5 12 22C11.7 16.5 7.5 12.3 2 12C7.5 11.7 11.7 7.5 12 2Z"
        fill="url(#northSparkGrad)"
      />
    </Svg>
  );
}

// ─── Tonal Containers ─────────────────────────────────────────────────────────

export function TonalCard({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return <View style={[{ backgroundColor: colors.bgSurface, borderRadius: 24 }, style]}>{children}</View>;
}

export function TonalSub({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return <View style={[{ backgroundColor: colors.bgElevated, borderRadius: 16 }, style]}>{children}</View>;
}

// ─── Segmented Tabs ───────────────────────────────────────────────────────────

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  compact = false,
}: {
  tabs: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  compact?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.segTrack, { backgroundColor: colors.bgSurface }]}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(tab.id)}
            style={[
              styles.segItem,
              compact ? styles.segItemCompact : null,
              active ? { backgroundColor: colors.bgElevated } : null,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.segLabel,
                compact ? styles.segLabelCompact : null,
                { color: active ? colors.textPrimary : colors.textMuted },
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ─── Bottom Sheet Modal ───────────────────────────────────────────────────────

export function BottomSheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
  scrollable = true,
  maxHeightPct = 0.9,
  footer,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  scrollable?: boolean;
  maxHeightPct?: number;
  footer?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [translateY] = useState(() => new Animated.Value(48));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
        Animated.spring(translateY, { toValue: 0, damping: 24, stiffness: 260, useNativeDriver: true }),
      ]).start();
    } else {
      opacity.setValue(0);
      translateY.setValue(48);
    }
  }, [visible, opacity, translateY]);

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        style={styles.sheetRoot}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Animated.View style={[styles.sheetBackdrop, { backgroundColor: colors.backdrop, opacity }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close sheet" />
        </Animated.View>
        <Animated.View
          style={[
            styles.sheetPanel,
            {
              backgroundColor: colors.bgSurface,
              maxHeight: `${Math.round(maxHeightPct * 100)}%`,
              paddingBottom: Math.max(insets.bottom, 16),
              transform: [{ translateY }],
            },
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: colors.dividerStrong }]} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.sheetTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={[styles.sheetSubtitle, { color: colors.textMuted }]} numberOfLines={2}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              style={({ pressed }) => [
                styles.sheetCloseBtn,
                { backgroundColor: colors.bgElevated, opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Feather name="x" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
          {scrollable ? (
            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetBody}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
          ) : (
            <View style={[styles.sheetBody, { flex: 1 }]}>{children}</View>
          )}
          {footer ? <View style={[styles.sheetFooter, { borderTopColor: colors.divider }]}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Pure RN Draggable Range Slider ───────────────────────────────────────────

export function RangeSlider({
  value,
  min,
  max,
  step = 1,
  disabled = false,
  onChange,
  onChangeEnd,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (next: number) => void;
  onChangeEnd?: (next: number) => void;
}) {
  const { colors } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);

  const computeValue = useCallback(
    (locationX: number) => {
      const width = Math.max(1, trackWidth);
      const ratio = Math.max(0, Math.min(1, locationX / width));
      if (max <= min) return min;
      const raw = min + ratio * (max - min);
      const snapped = Math.round((raw - min) / step) * step + min;
      return Math.max(min, Math.min(max, snapped));
    },
    [trackWidth, min, max, step],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onMoveShouldSetPanResponder: () => !disabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          onChange(computeValue(evt.nativeEvent.locationX));
        },
        onPanResponderMove: (evt) => {
          onChange(computeValue(evt.nativeEvent.locationX));
        },
        onPanResponderRelease: (evt) => {
          const val = computeValue(evt.nativeEvent.locationX);
          onChange(val);
          onChangeEnd?.(val);
        },
      }),
    [disabled, onChange, onChangeEnd, computeValue],
  );

  const safeRange = Math.max(1, max - min);
  const pct = max <= min ? 0 : Math.max(0, Math.min(1, (value - min) / safeRange));
  const thumbLeft = Math.max(0, Math.min(Math.max(0, trackWidth - 20), pct * Math.max(0, trackWidth - 20)));

  return (
    <View
      style={[styles.sliderWrap, disabled ? { opacity: 0.45 } : null]}
      onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
      {...panResponder.panHandlers}
    >
      <View pointerEvents="none" style={[styles.sliderTrack, { backgroundColor: colors.bgHighest }]}>
        <View style={[styles.sliderFill, { width: `${pct * 100}%`, backgroundColor: colors.accent }]} />
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.sliderThumb,
          {
            left: thumbLeft,
            backgroundColor: colors.accent,
            borderColor: colors.bgSurface,
          },
        ]}
      />
    </View>
  );
}

// ─── Pill Toggle Switch ───────────────────────────────────────────────────────

export function NorthSwitch({
  value,
  onValueChange,
  disabled = false,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const [anim] = useState(() => new Animated.Value(value ? 1 : 0));

  useEffect(() => {
    Animated.timing(anim, { toValue: value ? 1 : 0, duration: 180, useNativeDriver: false }).start();
  }, [value, anim]);

  const tx = anim.interpolate({ inputRange: [0, 1], outputRange: [2, 22] });
  const bg = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.bgHighest, colors.accent],
  });
  const thumb = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.textSecondary, colors.accentOn],
  });

  return (
    <Pressable
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <Animated.View style={[styles.switchTrack, { backgroundColor: bg }]}>
        <Animated.View style={[styles.switchThumb, { backgroundColor: thumb, transform: [{ translateX: tx }] }]} />
      </Animated.View>
    </Pressable>
  );
}

// ─── Pill Toast Provider ──────────────────────────────────────────────────────

type ToastContextValue = {
  showToast: (message: string, tone?: "default" | "success" | "error") => void;
};

const ToastContext = createContext<ToastContextValue>({ showToast: () => {} });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ message: string; tone: "default" | "success" | "error" } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [opacity] = useState(() => new Animated.Value(0));

  const showToast = useCallback(
    (message: string, tone: "default" | "success" | "error" = "default") => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setToast({ message, tone });
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
      timerRef.current = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => {
          setToast(null);
        });
      }, 2200);
    },
    [opacity],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.toastPill,
            {
              top: Math.max(insets.top + 8, 16),
              backgroundColor: colors.textPrimary,
              opacity,
            },
          ]}
        >
          <Feather
            name={toast.tone === "error" ? "alert-circle" : "check"}
            size={14}
            color={toast.tone === "error" ? colors.neg : colors.bgCanvas}
          />
          <Text style={[styles.toastText, { color: colors.bgCanvas }]} numberOfLines={2}>
            {toast.message}
          </Text>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ─── Dropdown Select Picker ───────────────────────────────────────────────────

export type DropdownOption = { value: string; label: string; subtitle?: string };

export function DropdownSelect({
  label,
  value,
  options,
  placeholder = "Select...",
  onChange,
  disabled = false,
}: {
  label?: string;
  value: string;
  options: ReadonlyArray<DropdownOption>;
  placeholder?: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const selected = options.find((opt) => opt.value === value);

  return (
    <View style={{ gap: 6, opacity: disabled ? 0.45 : 1 }}>
      {label ? (
        <Text style={[styles.ddLabel, { color: colors.textMuted }]}>{label}</Text>
      ) : null}
      <Pressable
        disabled={disabled}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${selected?.label ?? placeholder}` : (selected?.label ?? placeholder)}
        style={[styles.ddTrigger, { backgroundColor: colors.bgElevated }]}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.ddValue,
            { color: selected ? colors.textPrimary : colors.textMuted },
          ]}
        >
          {selected?.label ?? placeholder}
        </Text>
        <Feather name="chevron-down" size={16} color={colors.textMuted} />
      </Pressable>

      <BottomSheet
        visible={open}
        title={label || placeholder}
        onClose={() => setOpen(false)}
        maxHeightPct={0.68}
      >
        <View style={[styles.ddList, { backgroundColor: colors.bgElevated }]}>
          {options.map((opt, idx) => {
            const active = opt.value === value;
            return (
              <Pressable
                key={`${opt.value}-${idx}`}
                onPress={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={({ pressed }) => [
                  styles.ddOption,
                  idx < options.length - 1
                    ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                    : null,
                  active ? { backgroundColor: colors.accentSoft } : null,
                  pressed ? { opacity: 0.75 } : null,
                ]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={[
                      styles.ddOptionText,
                      {
                        color: active ? colors.accent : colors.textPrimary,
                        fontWeight: active ? "600" : "500",
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {opt.label}
                  </Text>
                  {opt.subtitle ? (
                    <Text style={[styles.ddOptionSub, { color: colors.textMuted }]} numberOfLines={1}>
                      {opt.subtitle}
                    </Text>
                  ) : null}
                </View>
                {active ? <Feather name="check" size={16} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>
    </View>
  );
}

// ─── Empty State Card ─────────────────────────────────────────────────────────

export function EmptyStateCard({
  icon = "inbox",
  message,
  actionLabel,
  onAction,
}: {
  icon?: React.ComponentProps<typeof Feather>["name"];
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <TonalCard style={styles.emptyCard}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.bgElevated }]}>
        <Feather name={icon} size={18} color={colors.textMuted} />
      </View>
      <Text style={[styles.emptyText, { color: colors.textMuted }]}>{message}</Text>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={[styles.emptyBtn, { backgroundColor: colors.bgElevated }]}
        >
          <Text style={[styles.emptyBtnText, { color: colors.accent }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </TonalCard>
  );
}

const styles = StyleSheet.create({
  segTrack: {
    flexDirection: "row",
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  segItem: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  segItemCompact: {
    paddingVertical: 7,
    paddingHorizontal: 6,
  },
  segLabel: {
    fontFamily: "Hanken Grotesk",
    fontSize: 12,
    fontWeight: "600",
  },
  segLabelCompact: {
    fontSize: 11,
  },
  sheetRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  sheetPanel: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: "hidden",
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 999,
    alignSelf: "center",
    marginTop: 10,
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  sheetTitle: {
    fontFamily: "Hanken Grotesk",
    fontSize: 17,
    fontWeight: "600",
  },
  sheetSubtitle: {
    fontFamily: "Inter",
    fontSize: 12,
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetBody: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 20,
  },
  sheetFooter: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sliderWrap: {
    height: 28,
    justifyContent: "center",
    position: "relative",
  },
  sliderTrack: {
    height: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  sliderFill: {
    height: "100%",
    borderRadius: 999,
  },
  sliderThumb: {
    position: "absolute",
    top: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 3,
  },
  switchTrack: {
    width: 48,
    height: 28,
    borderRadius: 14,
    justifyContent: "center",
  },
  switchThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  toastPill: {
    position: "absolute",
    alignSelf: "center",
    zIndex: 200,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    maxWidth: "88%",
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  toastText: {
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "600",
  },
  emptyCard: {
    padding: 28,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  emptyIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    fontFamily: "Inter",
    fontSize: 13,
    textAlign: "center",
  },
  emptyBtn: {
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  emptyBtnText: {
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "600",
  },
  ddLabel: {
    fontFamily: "Inter",
    fontSize: 11,
    fontWeight: "600",
  },
  ddTrigger: {
    height: 46,
    borderRadius: 16,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  ddValue: {
    flex: 1,
    fontFamily: "Inter",
    fontSize: 13,
    fontWeight: "500",
  },
  ddList: {
    borderRadius: 18,
    overflow: "hidden",
  },
  ddOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  ddOptionText: {
    fontFamily: "Inter",
    fontSize: 14,
  },
  ddOptionSub: {
    fontFamily: "Inter",
    fontSize: 11,
    marginTop: 2,
  },
});

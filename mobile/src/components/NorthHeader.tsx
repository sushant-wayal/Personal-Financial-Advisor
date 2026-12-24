import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTheme } from "../providers/ThemeProvider";
import { useAdvisorContext } from "../providers/AdvisorProvider";
import { SparkIcon } from "./ui/NorthPrimitives";

export function NorthHeader({
  title,
  subtitle,
  showBack = false,
  onBack,
  showAsk = true,
  rightAction,
}: {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  showAsk?: boolean;
  rightAction?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const { openAdvisor } = useAdvisorContext();

  return (
    <View style={styles.header}>
      <View style={styles.left}>
        {showBack && onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={onBack}
            style={({ pressed }) => [
              styles.backBtn,
              { backgroundColor: colors.bgSurface, opacity: pressed ? 0.75 : 1 },
            ]}
          >
            <Feather name="chevron-left" size={20} color={colors.textPrimary} />
          </Pressable>
        ) : null}
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.subtitle, { color: colors.textMuted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.right}>
        {showAsk ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ask North Advisor"
            onPress={openAdvisor}
            style={({ pressed }) => [
              styles.askPill,
              { backgroundColor: colors.bgSurface, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <SparkIcon size={15} />
            <Text style={[styles.askLabel, { color: colors.textPrimary }]}>Ask</Text>
          </Pressable>
        ) : null}
        {rightAction}
      </View>
    </View>
  );
}

export function HeaderCircleButton({
  icon,
  label,
  onPress,
  primary = false,
  disabled = false,
  children,
}: {
  icon?: React.ComponentProps<typeof Feather>["name"];
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.circleBtn,
        {
          backgroundColor: primary ? colors.ctaBg : colors.bgSurface,
          opacity: disabled ? 0.5 : pressed ? 0.78 : 1,
        },
      ]}
    >
      {children ?? (
        <Feather
          name={icon ?? "plus"}
          size={17}
          color={primary ? colors.ctaText : colors.textPrimary}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 12,
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: "Hanken Grotesk",
    fontSize: 22,
    fontWeight: "600",
    letterSpacing: -0.3,
  },
  subtitle: {
    fontFamily: "Inter",
    fontSize: 12,
  },
  right: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  askPill: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  askLabel: {
    fontFamily: "Inter",
    fontSize: 12,
    fontWeight: "600",
  },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
});

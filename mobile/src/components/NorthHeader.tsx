import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { useAdvisorContext } from "../providers/AdvisorProvider";
import { useUserProfile } from "../providers/UserProfileProvider";
import { GeminiBorderRing, PressScale } from "./ui/NorthPrimitives";
import { NoriMascot } from "./NoriMascot";
import { SkeletonBar } from "./ui/NorthSkeletons";

export function NorthHeader({
  title,
  subtitle,
  showBack = false,
  onBack,
  showAsk = true,
  showProfile = false,
  profileLoading = false,
  rightAction,
}: {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  showAsk?: boolean;
  showProfile?: boolean;
  profileLoading?: boolean;
  rightAction?: React.ReactNode;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const { openAdvisor, isAdvisorOpen } = useAdvisorContext();
  const { ownerName } = useUserProfile();
  const avatarInitial = ownerName.trim() ? ownerName.trim().charAt(0).toUpperCase() : "";

  return (
    <View style={styles.header}>
      <View style={styles.left}>
        {showBack && onBack ? (
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Go back"
            scaleTo={0.92}
            onPress={onBack}
            style={[styles.backBtn, { backgroundColor: colors.bgSurface }]}
          >
            <Feather name="chevron-left" size={20} color={colors.textPrimary} />
          </PressScale>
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
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Ask Nori"
            scaleTo={0.94}
            onPress={openAdvisor}
          >
            <GeminiBorderRing radius={18} gradientId="northAskRing">
              <View style={[styles.askPill, { backgroundColor: colors.bgSurface }]}>
                <NoriMascot size={32} mood={isAdvisorOpen ? "happy" : "idle"} showShadow={false} />
                <Text style={[styles.askLabel, { color: colors.textPrimary }]}>Ask Nori</Text>
              </View>
            </GeminiBorderRing>
          </PressScale>
        ) : null}
        {rightAction}
        {showProfile ? (
          !avatarInitial && profileLoading ? (
            <SkeletonBar width={36} height={36} radius={18} />
          ) : avatarInitial ? (
            <HeaderCircleButton
              label="Settings"
              onPress={() => router.push("/settings")}
            >
              <Text style={[styles.avatarText, { color: colors.textPrimary }]}>{avatarInitial}</Text>
            </HeaderCircleButton>
          ) : (
            <HeaderCircleButton
              icon="user"
              label="Settings"
              onPress={() => router.push("/settings")}
            />
          )
        ) : null}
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
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      scaleTo={0.9}
      onPress={onPress}
      style={[
        styles.circleBtn,
        { backgroundColor: primary ? colors.ctaBg : colors.bgSurface },
      ]}
    >
      {children ?? (
        <Feather
          name={icon ?? "plus"}
          size={17}
          color={primary ? colors.ctaText : colors.textPrimary}
        />
      )}
    </PressScale>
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
    height: 40,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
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
  avatarText: {
    fontFamily: "Inter",
    fontSize: 13,
    fontWeight: "600",
  },
});

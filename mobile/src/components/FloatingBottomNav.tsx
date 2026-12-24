import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../providers/ThemeProvider";

export type RootTabRoute = "/" | "/transactions" | "/goals" | "/wealth";

type NavItem = {
  route: RootTabRoute;
  label: string;
  icon: React.ComponentProps<typeof Feather>["name"];
};

const NAV_ITEMS: NavItem[] = [
  { route: "/", label: "Home", icon: "compass" },
  { route: "/transactions", label: "Money", icon: "repeat" },
  { route: "/goals", label: "Plan", icon: "target" },
  { route: "/wealth", label: "Wealth", icon: "trending-up" },
];

export function rootTabForPath(pathname: string): RootTabRoute | null {
  if (pathname === "/" || pathname.startsWith("/insights")) return "/";
  if (pathname.startsWith("/transactions") || pathname.startsWith("/budgets") || pathname.startsWith("/subscriptions")) {
    return "/transactions";
  }
  if (pathname.startsWith("/goals") || pathname.startsWith("/simulation")) return "/goals";
  if (
    pathname.startsWith("/wealth") ||
    pathname.startsWith("/networth") ||
    pathname.startsWith("/investments") ||
    pathname.startsWith("/investment-history") ||
    pathname.startsWith("/stock-intelligence") ||
    pathname.startsWith("/ipo-intelligence")
  ) {
    return "/wealth";
  }
  return null;
}

const HIDE_NAV_PREFIXES = ["/settings", "/networth/add", "/networth/form", "/insights"];

export default function FloatingBottomNav() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const { colors } = useTheme();

  if (HIDE_NAV_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return null;
  }

  const activeRoute = rootTabForPath(pathname);

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.bgNav,
          borderTopColor: colors.divider,
          paddingBottom: Math.max(insets.bottom, 12),
        },
      ]}
    >
      {NAV_ITEMS.map((item) => {
        const active = item.route === activeRoute;
        return (
          <Pressable
            key={item.route}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={item.label}
            onPress={() => {
              if (pathname !== item.route) {
                router.replace(item.route);
              }
            }}
            style={styles.item}
          >
            <View
              style={[
                styles.pill,
                {
                  backgroundColor: active ? colors.accentContainer : "transparent",
                },
              ]}
            >
              <Feather
                name={item.icon}
                size={19}
                color={active ? colors.accentContainerText : colors.textMuted}
              />
            </View>
            <Text
              style={[
                styles.label,
                {
                  color: active ? colors.textPrimary : colors.textMuted,
                  fontWeight: active ? "600" : "500",
                },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 70,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingTop: 8,
    paddingHorizontal: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: {
    flex: 1,
    alignItems: "center",
    gap: 4,
    paddingVertical: 2,
  },
  pill: {
    width: 56,
    height: 32,
    borderRadius: 999,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontFamily: "Inter",
    fontSize: 11,
  },
});

import React, { useEffect, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { usePathname, useRouter } from "expo-router";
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
const DOCK_PAD = 5;

function NavTabButton({
  item,
  active,
  onPress,
}: {
  item: NavItem;
  active: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const [pressScale] = useState(() => new Animated.Value(1));

  const bounce = (toValue: number) => {
    Animated.spring(pressScale, {
      toValue,
      damping: 16,
      stiffness: 320,
      mass: 0.55,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={item.label}
      onPress={onPress}
      onPressIn={() => bounce(0.9)}
      onPressOut={() => bounce(1)}
      style={styles.item}
    >
      <Animated.View style={[styles.itemInner, { transform: [{ scale: pressScale }] }]}>
        <Feather
          name={item.icon}
          size={17}
          color={active ? colors.accentContainerText : colors.textMuted}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.label,
            {
              color: active ? colors.accentContainerText : colors.textMuted,
              fontWeight: active ? "600" : "500",
            },
          ]}
        >
          {item.label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

export default function FloatingBottomNav() {
  const router = useRouter();
  const pathname = usePathname();
  const { colors, isDark } = useTheme();

  const activeRoute = rootTabForPath(pathname);
  const activeIdx = Math.max(0, NAV_ITEMS.findIndex((item) => item.route === activeRoute));
  const [dockWidth, setDockWidth] = useState(0);
  const [slide] = useState(() => new Animated.Value(activeIdx));

  useEffect(() => {
    Animated.spring(slide, {
      toValue: activeIdx,
      damping: 20,
      stiffness: 260,
      mass: 0.72,
      useNativeDriver: true,
    }).start();
  }, [activeIdx, slide]);

  if (HIDE_NAV_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return null;
  }

  const innerWidth = Math.max(0, dockWidth - DOCK_PAD * 2 - 2);
  const slotWidth = innerWidth / NAV_ITEMS.length;
  const tx = slide.interpolate({
    inputRange: NAV_ITEMS.map((_, i) => i),
    outputRange: NAV_ITEMS.map((_, i) => i * slotWidth),
  });

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { bottom: 12 },
      ]}
    >
      <View
        onLayout={(e) => setDockWidth(e.nativeEvent.layout.width)}
        style={[
          styles.dock,
          {
            backgroundColor: isDark ? "rgba(26, 27, 30, 0.93)" : "rgba(248, 250, 253, 0.95)",
            borderColor: isDark ? "rgba(168, 199, 250, 0.14)" : "rgba(11, 87, 208, 0.10)",
            shadowOpacity: isDark ? 0.42 : 0.12,
          },
        ]}
      >
        {slotWidth > 0 && activeRoute !== null ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activeCapsule,
              {
                width: slotWidth,
                backgroundColor: colors.accentContainer,
                transform: [{ translateX: tx }],
              },
            ]}
          />
        ) : null}

        {NAV_ITEMS.map((item) => (
          <NavTabButton
            key={item.route}
            item={item}
            active={item.route === activeRoute}
            onPress={() => {
              if (pathname !== item.route) {
                router.replace(item.route);
              }
            }}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 28,
    right: 28,
    zIndex: 70,
  },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    height: 54,
    borderRadius: 27,
    padding: DOCK_PAD,
    borderWidth: 1,
    shadowColor: "#000",
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  activeCapsule: {
    position: "absolute",
    top: DOCK_PAD,
    bottom: DOCK_PAD,
    left: DOCK_PAD,
    borderRadius: 22,
  },
  item: {
    flex: 1,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  itemInner: {
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  label: {
    fontFamily: "Inter",
    fontSize: 10,
  },
});

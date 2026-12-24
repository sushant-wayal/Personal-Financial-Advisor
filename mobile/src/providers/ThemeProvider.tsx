import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type ThemeMode = "dark" | "light";

export type ThemeColors = {
  bgStudio: string;
  bgCanvas: string;
  bgSurface: string;
  bgElevated: string;
  bgHighest: string;
  bgNav: string;
  divider: string;
  dividerStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentOn: string;
  accentContainer: string;
  accentContainerText: string;
  accentSoft: string;
  ctaBg: string;
  ctaText: string;
  pos: string;
  posSoft: string;
  warn: string;
  warnSoft: string;
  neg: string;
  negSoft: string;
  chartPalette: [string, string, string, string, string];
  backdrop: string;
  isDark: boolean;
};

export const DARK_COLORS: ThemeColors = {
  bgStudio: "#0B0B0C",
  bgCanvas: "#131314",
  bgSurface: "#1E1F20",
  bgElevated: "#282A2C",
  bgHighest: "#333537",
  bgNav: "rgba(30, 31, 32, 0.96)",
  divider: "rgba(227, 227, 227, 0.08)",
  dividerStrong: "rgba(227, 227, 227, 0.14)",
  textPrimary: "#E3E3E3",
  textSecondary: "#C4C7C5",
  textMuted: "#8E918F",
  accent: "#A8C7FA",
  accentOn: "#062E6F",
  accentContainer: "#004A77",
  accentContainerText: "#C2E7FF",
  accentSoft: "rgba(168, 199, 250, 0.12)",
  ctaBg: "#A8C7FA",
  ctaText: "#062E6F",
  pos: "#81C995",
  posSoft: "rgba(129, 201, 149, 0.14)",
  warn: "#FDD663",
  warnSoft: "rgba(253, 214, 99, 0.14)",
  neg: "#F28B82",
  negSoft: "rgba(242, 139, 130, 0.14)",
  chartPalette: ["#A8C7FA", "#81C995", "#FDD663", "#C58AF9", "#F28B82"],
  backdrop: "rgba(0, 0, 0, 0.62)",
  isDark: true,
};

export const LIGHT_COLORS: ThemeColors = {
  bgStudio: "#E5E9F0",
  bgCanvas: "#FFFFFF",
  bgSurface: "#F0F4F9",
  bgElevated: "#E3E8EF",
  bgHighest: "#D7DEE8",
  bgNav: "rgba(240, 244, 249, 0.96)",
  divider: "rgba(31, 31, 31, 0.08)",
  dividerStrong: "rgba(31, 31, 31, 0.14)",
  textPrimary: "#1F1F1F",
  textSecondary: "#444746",
  textMuted: "#747775",
  accent: "#0B57D0",
  accentOn: "#FFFFFF",
  accentContainer: "#D3E3FD",
  accentContainerText: "#041E49",
  accentSoft: "rgba(11, 87, 208, 0.09)",
  ctaBg: "#0B57D0",
  ctaText: "#FFFFFF",
  pos: "#137333",
  posSoft: "rgba(19, 115, 51, 0.10)",
  warn: "#B06000",
  warnSoft: "rgba(176, 96, 0, 0.10)",
  neg: "#C5221F",
  negSoft: "rgba(197, 34, 31, 0.10)",
  chartPalette: ["#0B57D0", "#137333", "#B06000", "#7627BB", "#C5221F"],
  backdrop: "rgba(15, 23, 42, 0.45)",
  isDark: false,
};

const STORAGE_KEY = "north:theme-mode";

type ThemeContextValue = {
  mode: ThemeMode;
  colors: ThemeColors;
  isDark: boolean;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("dark");

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (!mounted) return;
        if (saved === "light" || saved === "dark") {
          setModeState(saved);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
  }, []);

  const toggleMode = useCallback(() => {
    setModeState((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  const colors = mode === "dark" ? DARK_COLORS : LIGHT_COLORS;

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, colors, isDark: mode === "dark", setMode, toggleMode }),
    [mode, colors, setMode, toggleMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      mode: "dark",
      colors: DARK_COLORS,
      isDark: true,
      setMode: () => {},
      toggleMode: () => {},
    };
  }
  return ctx;
}

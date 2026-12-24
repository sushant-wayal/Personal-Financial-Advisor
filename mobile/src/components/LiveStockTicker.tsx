import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { MobileLiveStockQuote } from "../hooks/useLiveStockQuotes";
import { formatCurrencyAmount } from "../providers/CurrencyProvider";
import { useTheme } from "../providers/ThemeProvider";

interface LiveStockTickerProps {
  quote?: MobileLiveStockQuote;
  fallbackPrice?: number | null;
  showChange?: boolean;
  size?: "sm" | "md" | "lg";
}

export function LiveStockTicker({
  quote,
  fallbackPrice,
  showChange = true,
  size = "md",
}: LiveStockTickerProps) {
  const { colors } = useTheme();
  const currentPrice = quote?.price ?? fallbackPrice ?? 0;
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const prevPriceRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevPriceRef.current !== null && prevPriceRef.current > 0 && prevPriceRef.current !== currentPrice) {
      const direction = currentPrice > prevPriceRef.current ? "up" : "down";
      const triggerTimer = setTimeout(() => setFlash(direction), 0);
      const resetTimer = setTimeout(() => setFlash(null), 900);
      prevPriceRef.current = currentPrice;
      return () => {
        clearTimeout(triggerTimer);
        clearTimeout(resetTimer);
      };
    }
    prevPriceRef.current = currentPrice;
  }, [currentPrice]);

  const isPositive = (quote?.change ?? 0) >= 0;
  const changeFormatted = quote
    ? `${isPositive ? "+" : ""}${quote.changePercent.toFixed(2)}%`
    : null;

  const fontSizes = {
    sm: { price: 13, change: 11 },
    md: { price: 15, change: 11 },
    lg: { price: 22, change: 12 },
  }[size];

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.priceBox,
          flash === "up"
            ? { backgroundColor: colors.posSoft }
            : flash === "down"
              ? { backgroundColor: colors.negSoft }
              : null,
        ]}
      >
        <Text
          style={[
            styles.priceText,
            {
              fontSize: fontSizes.price,
              color: flash === "up" ? colors.pos : flash === "down" ? colors.neg : colors.textPrimary,
            },
          ]}
        >
          {formatCurrencyAmount(currentPrice, "INR", 2)}
        </Text>
      </View>
      {showChange && quote ? (
        <Text
          style={[
            styles.changeText,
            { fontSize: fontSizes.change, color: isPositive ? colors.pos : colors.neg },
          ]}
        >
          {changeFormatted}
        </Text>
      ) : null}
    </View>
  );
}

export function LiveMarketBadge({
  isOpen,
  session,
}: {
  isOpen?: boolean;
  session?: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: isOpen ? colors.posSoft : colors.bgSurface },
      ]}
    >
      <View
        style={[
          styles.dot,
          { backgroundColor: isOpen ? colors.pos : colors.textMuted },
        ]}
      />
      <Text
        style={[
          styles.badgeText,
          { color: isOpen ? colors.pos : colors.textMuted },
        ]}
        numberOfLines={1}
      >
        {isOpen ? "NSE Live" : session === "PRE_OPEN" ? "Pre-Open" : "Closed"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "flex-end",
  },
  priceBox: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 6,
  },
  priceText: {
    fontFamily: "Inter",
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  changeText: {
    fontFamily: "Inter",
    fontWeight: "500",
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontFamily: "Inter",
    fontSize: 11,
    fontWeight: "600",
  },
});

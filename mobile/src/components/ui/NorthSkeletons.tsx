import React, { useEffect, useState } from "react";
import { Animated, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../providers/ThemeProvider";
import { TonalCard } from "./NorthPrimitives";

export function SkeletonBar({
  width = "100%",
  height = 14,
  radius = 8,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.38));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.85, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.38, duration: 750, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        { width, height, borderRadius: radius, backgroundColor: colors.bgElevated, opacity },
        style,
      ]}
    />
  );
}

export function CardLinesSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <View style={{ gap: 10, paddingVertical: 8 }}>
      {Array.from({ length: lines }).map((_, idx) => (
        <SkeletonBar
          key={idx}
          width={idx === lines - 1 ? "64%" : idx % 2 === 0 ? "96%" : "86%"}
          height={13}
        />
      ))}
    </View>
  );
}

export function HomeSkeleton() {
  return (
    <View style={styles.screenPad}>
      <View style={styles.gap8}>
        <View style={styles.rowBetween}>
          <SkeletonBar width={86} height={12} />
          <SkeletonBar width={108} height={24} radius={12} />
        </View>
        <SkeletonBar width="64%" height={40} radius={10} />
        <View style={styles.rowGap}>
          <SkeletonBar width={88} height={12} />
          <SkeletonBar width={88} height={12} />
          <SkeletonBar width={82} height={12} />
        </View>
      </View>

      <TonalCard style={styles.metricsCard}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ flex: 1, gap: 6 }}>
            <SkeletonBar width="60%" height={10} />
            <SkeletonBar width="78%" height={18} />
          </View>
        ))}
      </TonalCard>

      <TonalCard style={styles.card}>
        <View style={styles.rowBetween}>
          <SkeletonBar width={76} height={15} />
          <SkeletonBar width={160} height={32} radius={16} />
        </View>
        <SkeletonBar width="100%" height={30} radius={15} />
        <SkeletonBar width="42%" height={12} />
        <SkeletonBar width="100%" height={112} radius={16} />
      </TonalCard>

      <TonalCard style={styles.card}>
        <View style={styles.rowBetween}>
          <SkeletonBar width={84} height={15} />
          <SkeletonBar width={52} height={12} />
        </View>
        <CardLinesSkeleton lines={3} />
      </TonalCard>
    </View>
  );
}

export function InsightsSkeleton() {
  return (
    <View style={styles.screenPad}>
      <View style={styles.rowGap}>
        <TonalCard style={[styles.card, { width: 256 }]}>
          <SkeletonBar width="45%" height={11} />
          <CardLinesSkeleton lines={3} />
        </TonalCard>
        <TonalCard style={[styles.card, { width: 160 }]}>
          <SkeletonBar width="55%" height={11} />
          <CardLinesSkeleton lines={3} />
        </TonalCard>
      </View>
      <TonalCard style={styles.card}>
        <SkeletonBar width={110} height={16} />
        <CardLinesSkeleton lines={5} />
        <SkeletonBar width="100%" height={92} radius={14} />
      </TonalCard>
    </View>
  );
}

export function LedgerFooterSkeleton() {
  return (
    <TonalCard style={[styles.listCard, { marginTop: 10 }]}>
      {[0, 1].map((i) => (
        <View key={i} style={styles.txRow}>
          <SkeletonBar width={38} height={38} radius={19} />
          <View style={{ flex: 1, gap: 6 }}>
            <SkeletonBar width={i === 0 ? "58%" : "46%"} height={13} />
            <SkeletonBar width="38%" height={10} />
          </View>
          <SkeletonBar width={64} height={13} />
        </View>
      ))}
    </TonalCard>
  );
}

export function LedgerSkeleton() {
  return (
    <View style={styles.gap14}>
      <View style={styles.rowGap}>
        <SkeletonBar width="84%" height={42} radius={21} />
        <SkeletonBar width={42} height={42} radius={21} />
      </View>
      <View style={styles.rowGap}>
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBar key={i} height={32} radius={16} style={{ flex: 1 }} />
        ))}
      </View>
      <SkeletonBar width={68} height={12} />
      <LedgerFooterSkeleton />
      <SkeletonBar width={110} height={12} />
      <LedgerFooterSkeleton />
    </View>
  );
}

export function BudgetsSkeleton() {
  return (
    <View style={styles.gap16}>
      <View style={styles.gap8}>
        <SkeletonBar width={112} height={12} />
        <SkeletonBar width="58%" height={34} radius={10} />
      </View>
      <TonalCard style={styles.listCard}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={[styles.card, { paddingVertical: 14, gap: 8 }]}>
            <View style={styles.rowBetween}>
              <SkeletonBar width="42%" height={13} />
              <SkeletonBar width="28%" height={12} />
            </View>
            <SkeletonBar width="100%" height={6} radius={3} />
          </View>
        ))}
      </TonalCard>
    </View>
  );
}

export function RecurringSkeleton() {
  return (
    <View style={styles.gap14}>
      <TonalCard style={styles.metricsCard}>
        {[0, 1].map((i) => (
          <View key={i} style={{ flex: 1, gap: 6 }}>
            <SkeletonBar width="70%" height={11} />
            <SkeletonBar width="60%" height={20} />
          </View>
        ))}
      </TonalCard>
      <TonalCard style={styles.listCard}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={styles.txRow}>
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBar width="52%" height={13} />
              <SkeletonBar width="68%" height={10} />
            </View>
            <SkeletonBar width={58} height={26} radius={13} />
          </View>
        ))}
      </TonalCard>
    </View>
  );
}

export function SafetySkeleton() {
  return (
    <View style={styles.gap16}>
      <View style={styles.gap8}>
        <View style={styles.rowBetween}>
          <SkeletonBar width={104} height={12} />
          <SkeletonBar width={86} height={24} radius={12} />
        </View>
        <SkeletonBar width="60%" height={36} radius={10} />
        <SkeletonBar width="72%" height={12} />
        <SkeletonBar width="100%" height={6} radius={3} />
      </View>
      <TonalCard style={styles.card}>
        <SkeletonBar width="46%" height={14} />
        <View style={styles.rowGap}>
          <SkeletonBar height={74} radius={16} style={{ flex: 1 }} />
          <SkeletonBar height={74} radius={16} style={{ flex: 1 }} />
        </View>
      </TonalCard>
      <TonalCard style={styles.card}>
        <CardLinesSkeleton lines={3} />
      </TonalCard>
    </View>
  );
}

export function GoalsSkeleton() {
  return (
    <View style={styles.gap14}>
      <View style={styles.rowBetween}>
        <View style={styles.rowGap}>
          <SkeletonBar width={84} height={30} radius={15} />
          <SkeletonBar width={104} height={30} radius={15} />
        </View>
        <SkeletonBar width={92} height={30} radius={15} />
      </View>
      {[0, 1, 2].map((i) => (
        <TonalCard key={i} style={styles.card}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBar width="58%" height={15} />
              <SkeletonBar width="40%" height={11} />
            </View>
            <SkeletonBar width={32} height={32} radius={16} />
          </View>
          <SkeletonBar width="100%" height={6} radius={3} />
          <View style={styles.rowBetween}>
            <SkeletonBar width="44%" height={11} />
            <SkeletonBar width="22%" height={11} />
          </View>
        </TonalCard>
      ))}
    </View>
  );
}

export function NetWorthSkeleton() {
  return (
    <View style={styles.gap16}>
      <View style={styles.gap8}>
        <View style={styles.rowBetween}>
          <SkeletonBar width={96} height={12} />
          <SkeletonBar width={92} height={24} radius={12} />
        </View>
        <SkeletonBar width="62%" height={36} radius={10} />
        <SkeletonBar width="56%" height={12} />
      </View>
      <View style={styles.rowGap}>
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBar key={i} width={76} height={32} radius={16} />
        ))}
      </View>
      <TonalCard style={styles.listCard}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={styles.txRow}>
            <SkeletonBar width={38} height={38} radius={19} />
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBar width="54%" height={13} />
              <SkeletonBar width="38%" height={10} />
            </View>
            <SkeletonBar width={72} height={13} />
          </View>
        ))}
      </TonalCard>
    </View>
  );
}

export function CycleSkeleton() {
  return (
    <View style={styles.gap14}>
      <TonalCard style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={{ gap: 6 }}>
            <SkeletonBar width={150} height={15} />
            <SkeletonBar width={68} height={11} />
          </View>
          <SkeletonBar width={64} height={24} radius={12} />
        </View>
        <SkeletonBar width="54%" height={30} radius={8} />
        <SkeletonBar width="100%" height={28} radius={14} />
        <SkeletonBar width="100%" height={28} radius={14} />
        <SkeletonBar width="100%" height={28} radius={14} />
        <SkeletonBar width="100%" height={46} radius={23} />
      </TonalCard>
      <TonalCard style={styles.card}>
        <CardLinesSkeleton lines={3} />
      </TonalCard>
    </View>
  );
}

export function StocksSkeleton() {
  return (
    <View style={styles.gap14}>
      <View style={styles.rowBetween}>
        <View style={styles.rowGap}>
          <SkeletonBar width={66} height={26} radius={13} />
          <SkeletonBar width={50} height={26} radius={13} />
          <SkeletonBar width={48} height={26} radius={13} />
        </View>
        <SkeletonBar width={136} height={32} radius={16} />
      </View>
      {[0, 1].map((i) => (
        <TonalCard key={i} style={styles.card}>
          <View style={styles.rowBetween}>
            <SkeletonBar width={108} height={18} />
            <SkeletonBar width={74} height={18} />
          </View>
          <View style={styles.rowGap}>
            {[0, 1, 2].map((j) => (
              <SkeletonBar key={j} height={36} style={{ flex: 1 }} />
            ))}
          </View>
          <CardLinesSkeleton lines={2} />
          <SkeletonBar width="100%" height={42} radius={21} />
        </TonalCard>
      ))}
    </View>
  );
}

export function IposSkeleton() {
  return (
    <View style={styles.gap14}>
      <View style={styles.rowGap}>
        {[0, 1, 2].map((i) => (
          <SkeletonBar key={i} height={54} radius={16} style={{ flex: 1 }} />
        ))}
      </View>
      <TonalCard style={styles.card}>
        <SkeletonBar width={120} height={22} radius={11} />
        <SkeletonBar width="72%" height={18} />
        <CardLinesSkeleton lines={2} />
      </TonalCard>
      <TonalCard style={styles.card}>
        <SkeletonBar width="60%" height={16} />
        <SkeletonBar width="100%" height={36} radius={12} />
      </TonalCard>
    </View>
  );
}

export function HistoryListSkeleton() {
  return (
    <View style={styles.screenPad}>
      <TonalCard style={styles.metricsCard}>
        <View style={{ flex: 1, gap: 6 }}>
          <SkeletonBar width="42%" height={11} />
          <SkeletonBar width="58%" height={24} />
        </View>
        <SkeletonBar width={74} height={28} radius={14} />
      </TonalCard>
      <TonalCard style={styles.listCard}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={[styles.card, { paddingVertical: 14, gap: 6 }]}>
            <View style={styles.rowBetween}>
              <SkeletonBar width="46%" height={13} />
              <SkeletonBar width="26%" height={13} />
            </View>
            <SkeletonBar width="74%" height={10} />
          </View>
        ))}
      </TonalCard>
    </View>
  );
}

export function SettingsSkeleton() {
  return (
    <View style={styles.screenPad}>
      <TonalCard style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={{ gap: 6, flex: 1 }}>
            <SkeletonBar width="40%" height={14} />
            <SkeletonBar width="62%" height={11} />
          </View>
          <SkeletonBar width={48} height={28} radius={14} />
        </View>
      </TonalCard>
      <TonalCard style={styles.listCard}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={styles.txRow}>
            <SkeletonBar width={20} height={20} radius={10} />
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBar width="48%" height={13} />
              <SkeletonBar width="60%" height={10} />
            </View>
          </View>
        ))}
      </TonalCard>
    </View>
  );
}

export function AdvisorSuggestionsSkeleton() {
  return (
    <View style={{ width: "100%", gap: 10, marginTop: 14 }}>
      {[0, 1, 2].map((i) => (
        <TonalCard key={i} style={[styles.card, { paddingVertical: 16 }]}>
          <SkeletonBar width={i === 1 ? "74%" : "86%"} height={14} />
        </TonalCard>
      ))}
    </View>
  );
}

export function AdvisorHistorySkeleton() {
  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      {[0, 1, 2, 3].map((i) => (
        <TonalCard key={i} style={[styles.card, { paddingVertical: 14, borderRadius: 14 }]}>
          <SkeletonBar width={i % 2 === 0 ? "68%" : "52%"} height={13} />
          <SkeletonBar width="36%" height={10} />
        </TonalCard>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screenPad: { paddingHorizontal: 20, paddingTop: 4, gap: 16 },
  card: { padding: 18, gap: 12 },
  listCard: { overflow: "hidden" },
  metricsCard: { flexDirection: "row", padding: 16, gap: 12, alignItems: "center" },
  txRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8 },
  gap8: { gap: 8 },
  gap14: { gap: 14 },
  gap16: { gap: 16 },
});

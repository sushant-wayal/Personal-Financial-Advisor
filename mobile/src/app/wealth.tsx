import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { GeminiAmbientGlow, SegmentedTabs, SwipeTabPager } from "../components/ui/NorthPrimitives";
import { NetWorthTab } from "../components/wealth/NetWorthTab";
import { CycleTab } from "../components/wealth/CycleTab";
import { StocksTab } from "../components/wealth/StocksTab";
import { IposTab } from "../components/wealth/IposTab";

type WealthSub = "networth" | "cycle" | "stocks" | "ipos";
const WEALTH_TABS: ReadonlyArray<WealthSub> = ["networth", "cycle", "stocks", "ipos"];

export default function WealthScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ sub?: string }>();

  const [sub, setSub] = useState<WealthSub>(
    params.sub === "cycle" || params.sub === "stocks" || params.sub === "ipos"
      ? params.sub
      : "networth",
  );

  const [prevSubParam, setPrevSubParam] = useState(params.sub);
  if (params.sub !== prevSubParam) {
    setPrevSubParam(params.sub);
    if (
      params.sub === "networth" ||
      params.sub === "cycle" ||
      params.sub === "stocks" ||
      params.sub === "ipos"
    ) {
      setSub(params.sub);
    }
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader
        title="Wealth"
        showProfile
        rightAction={
          sub === "networth" ? (
            <HeaderCircleButton
              primary
              icon="plus"
              label="Add holding"
              onPress={() => router.push("/networth/add")}
            />
          ) : sub === "cycle" ? (
            <HeaderCircleButton
              icon="clock"
              label="Investment history"
              onPress={() => router.push("/investment-history")}
            />
          ) : undefined
        }
      />
      <View style={styles.container}>
        <SegmentedTabs
          compact
          value={sub}
          onChange={setSub}
          tabs={[
            { id: "networth", label: "Net Worth" },
            { id: "cycle", label: "Cycle" },
            { id: "stocks", label: "Stocks" },
            { id: "ipos", label: "IPOs" },
          ]}
        />
        <SwipeTabPager
          tabs={WEALTH_TABS}
          value={sub}
          onChange={setSub}
          renderTab={(id) =>
            id === "networth" ? (
              <NetWorthTab />
            ) : id === "cycle" ? (
              <CycleTab />
            ) : id === "stocks" ? (
              <StocksTab />
            ) : (
              <IposTab />
            )
          }
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  container: { flex: 1, paddingHorizontal: 20, gap: 16 },
});

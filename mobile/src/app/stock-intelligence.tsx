import React from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { NorthHeader } from "../components/NorthHeader";
import { StocksTab } from "../components/wealth/StocksTab";

export default function StockIntelligenceScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader title="Stocks" showBack onBack={() => router.back()} />
      <View style={styles.body}>
        <StocksTab />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 20 },
});

import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { NETWORTH_CONFIG } from "../../lib/networthConfig";
import { useTheme } from "../../providers/ThemeProvider";
import { NorthHeader } from "../../components/NorthHeader";
import { GeminiAmbientGlow, TonalCard } from "../../components/ui/NorthPrimitives";

function iconForType(type: string): React.ComponentProps<typeof Feather>["name"] {
  const map: Record<string, React.ComponentProps<typeof Feather>["name"]> = {
    mutualFund: "pie-chart",
    stock: "trending-up",
    pPFAccount: "shield",
    ePFAccount: "briefcase",
    fDAccount: "lock",
    rDAccount: "repeat",
    vehicleAsset: "truck",
    plotAsset: "map",
    independentPropertyAsset: "home",
    apartmentAsset: "home",
    jewelleryAsset: "award",
    receivableAsset: "arrow-down-left",
    loanLiability: "percent",
    creditCardLiability: "credit-card",
    bnplLiability: "shopping-bag",
    borrowedLiability: "users",
  };
  return map[type] ?? "layers";
}

export default function AddNetWorthScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { filter } = useLocalSearchParams<{ filter?: string }>();

  const configs = Object.values(NETWORTH_CONFIG);
  const assets = configs.filter((c) => c.category === "asset");
  const liabilities = configs.filter((c) => c.category === "liability");

  const renderSection = (title: string, items: typeof configs) => (
    <View style={{ gap: 8 }}>
      <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>{title}</Text>
      <TonalCard style={styles.listCard}>
        {items.map((cfg, idx) => (
          <Pressable
            key={cfg.type}
            onPress={() => router.push({ pathname: "/networth/form", params: { type: cfg.type } })}
            style={({ pressed }) => [
              styles.item,
              idx < items.length - 1
                ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                : null,
              { opacity: pressed ? 0.78 : 1 },
            ]}
          >
            <View style={[styles.iconBox, { backgroundColor: colors.bgElevated }]}>
              <Feather
                name={iconForType(cfg.type)}
                size={16}
                color={cfg.category === "liability" ? colors.neg : colors.accent}
              />
            </View>
            <Text style={[styles.itemLabel, { color: colors.textPrimary }]}>{cfg.label}</Text>
            <Feather name="chevron-right" size={16} color={colors.textMuted} />
          </Pressable>
        ))}
      </TonalCard>
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader
        title={filter === "asset" ? "Add Asset" : filter === "liability" ? "Add Liability" : "Add Account"}
        showBack
        onBack={() => router.back()}
        showAsk={false}
      />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {!filter || filter === "asset" ? renderSection("Assets (12 types)", assets) : null}
        {!filter || filter === "liability" ? renderSection("Liabilities (4 types)", liabilities) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 20 },
  sectionLabel: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", paddingHorizontal: 4 },
  listCard: { overflow: "hidden" },
  item: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  iconBox: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  itemLabel: { flex: 1, fontFamily: "Inter", fontSize: 14, fontWeight: "500" },
});

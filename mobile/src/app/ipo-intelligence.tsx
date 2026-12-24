import React from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { NorthHeader } from "../components/NorthHeader";
import { IposTab } from "../components/wealth/IposTab";

export default function IpoIntelligenceScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader title="IPOs" showBack onBack={() => router.back()} />
      <View style={styles.body}>
        <IposTab />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 20 },
});

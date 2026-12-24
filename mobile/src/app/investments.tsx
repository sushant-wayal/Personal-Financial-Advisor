import React from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { CycleTab } from "../components/wealth/CycleTab";

export default function InvestmentsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader
        title="Cycle"
        showBack
        onBack={() => router.back()}
        rightAction={
          <HeaderCircleButton
            icon="clock"
            label="Investment history"
            onPress={() => router.push("/investment-history")}
          />
        }
      />
      <View style={styles.body}>
        <CycleTab />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 20 },
});

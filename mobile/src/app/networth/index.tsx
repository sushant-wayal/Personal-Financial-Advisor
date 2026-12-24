import React from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTheme } from "../../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../../components/NorthHeader";
import { NetWorthTab } from "../../components/wealth/NetWorthTab";

export default function NetWorthScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader
        title="Net Worth"
        showBack
        onBack={() => router.back()}
        rightAction={
          <HeaderCircleButton primary icon="plus" label="Add account" onPress={() => router.push("/networth/add")} />
        }
      />
      <View style={styles.body}>
        <NetWorthTab />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 20 },
});

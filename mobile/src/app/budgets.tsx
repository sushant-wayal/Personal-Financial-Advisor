import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { BudgetsTab } from "../components/money/BudgetsTab";

export default function BudgetsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const [addTrigger, setAddTrigger] = useState(0);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader
        title="Budgets"
        showBack
        onBack={() => router.back()}
        rightAction={
          <HeaderCircleButton
            primary
            icon="plus"
            label="Add budget"
            onPress={() => setAddTrigger((n) => n + 1)}
          />
        }
      />
      <View style={styles.body}>
        <BudgetsTab
          addTrigger={addTrigger}
          onJumpToTransactions={(categoryName) =>
            router.push({
              pathname: "/transactions",
              params: { sub: "ledger", category: categoryName, dateRange: "this_month" },
            })
          }
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 20 },
});

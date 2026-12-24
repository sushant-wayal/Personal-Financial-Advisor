import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { RecurringTab } from "../components/money/RecurringTab";

export default function SubscriptionsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const [addTrigger, setAddTrigger] = useState(0);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader
        title="Recurring"
        showBack
        onBack={() => router.back()}
        rightAction={
          <HeaderCircleButton
            primary
            icon="plus"
            label="Add commitment"
            onPress={() => setAddTrigger((n) => n + 1)}
          />
        }
      />
      <View style={styles.body}>
        <RecurringTab addTrigger={addTrigger} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { flex: 1, paddingHorizontal: 20 },
});

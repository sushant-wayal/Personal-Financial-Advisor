import React, { useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { SegmentedTabs } from "../components/ui/NorthPrimitives";
import { LedgerTab, type InitialLedgerFilters } from "../components/money/LedgerTab";
import { BudgetsTab } from "../components/money/BudgetsTab";
import { RecurringTab } from "../components/money/RecurringTab";

type MoneySub = "ledger" | "budgets" | "recurring";

export default function MoneyScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{
    sub?: string;
    category?: string;
    goalId?: string;
    dateRange?: string;
    dateFrom?: string;
    dateTo?: string;
  }>();

  const [sub, setSub] = useState<MoneySub>(
    params.sub === "budgets" || params.sub === "recurring" ? params.sub : "ledger",
  );
  const [ledgerFilters, setLedgerFilters] = useState<InitialLedgerFilters>({
    category: params.category,
    goalId: params.goalId,
    dateRange: params.dateRange,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
  });

  const [addTxTrigger, setAddTxTrigger] = useState(0);
  const [addBudgetTrigger, setAddBudgetTrigger] = useState(0);
  const [addSubTrigger, setAddSubTrigger] = useState(0);

  const paramSig = `${params.sub ?? ""}|${params.category ?? ""}|${params.goalId ?? ""}|${params.dateRange ?? ""}|${params.dateFrom ?? ""}|${params.dateTo ?? ""}`;
  const [prevParamSig, setPrevParamSig] = useState(paramSig);
  if (paramSig !== prevParamSig) {
    setPrevParamSig(paramSig);
    if (params.sub === "budgets" || params.sub === "recurring" || params.sub === "ledger") {
      setSub(params.sub);
    }
    if (
      params.category !== undefined ||
      params.goalId !== undefined ||
      params.dateRange !== undefined ||
      params.dateFrom !== undefined ||
      params.dateTo !== undefined
    ) {
      setLedgerFilters({
        category: params.category,
        goalId: params.goalId,
        dateRange: params.dateRange,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
      });
      if (!params.sub) setSub("ledger");
    }
  }

  const handleHeaderAdd = () => {
    if (sub === "ledger") setAddTxTrigger((n) => n + 1);
    else if (sub === "budgets") setAddBudgetTrigger((n) => n + 1);
    else setAddSubTrigger((n) => n + 1);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <NorthHeader
        title="Money"
        rightAction={
          <HeaderCircleButton
            primary
            icon="plus"
            label={
              sub === "ledger"
                ? "Add transaction"
                : sub === "budgets"
                  ? "Add budget"
                  : "Add recurring commitment"
            }
            onPress={handleHeaderAdd}
          />
        }
      />
      <View style={styles.container}>
        <SegmentedTabs
          value={sub}
          onChange={setSub}
          tabs={[
            { id: "ledger", label: "Transactions" },
            { id: "budgets", label: "Budgets" },
            { id: "recurring", label: "Recurring" },
          ]}
        />
        <View style={styles.body}>
          {sub === "ledger" ? (
            <LedgerTab addTrigger={addTxTrigger} initialFilters={ledgerFilters} />
          ) : sub === "budgets" ? (
            <BudgetsTab
              addTrigger={addBudgetTrigger}
              onJumpToTransactions={(categoryName) => {
                setLedgerFilters({
                  category: categoryName,
                  dateRange: "this_month",
                  goalId: "",
                });
                setSub("ledger");
              }}
            />
          ) : (
            <RecurringTab addTrigger={addSubTrigger} />
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  container: { flex: 1, paddingHorizontal: 20, gap: 16 },
  body: { flex: 1 },
});

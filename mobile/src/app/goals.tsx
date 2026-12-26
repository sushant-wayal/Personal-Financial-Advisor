import React, { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { apiUrl } from "../lib/apiBaseUrl";
import { fetchCachedValue } from "../lib/clientCache";
import { useTheme } from "../providers/ThemeProvider";
import { HeaderCircleButton, NorthHeader } from "../components/NorthHeader";
import { GeminiAmbientGlow, SegmentedTabs, SwipeTabPager } from "../components/ui/NorthPrimitives";
import { SafetyTab } from "../components/plan/SafetyTab";
import { GoalsTab, type GoalConflict } from "../components/plan/GoalsTab";
import { SimulatorTab } from "../components/plan/SimulatorTab";
import type { EmergencyFundData, Goal } from "../types/goal";

type PlanSub = "ef" | "goals" | "simulator";
const PLAN_TABS: ReadonlyArray<PlanSub> = ["ef", "goals", "simulator"];

type Overview = {
  goals: Goal[];
  completedGoals: Goal[];
  conflicts: GoalConflict[];
  monthlyCapacityLabel?: string;
  totalRecommendedMonthlyContributionLabel?: string;
  emergencyFund?: EmergencyFundData | null;
};

async function fetchOverview(force = false): Promise<Overview> {
  return fetchCachedValue(
    "goals:overview",
    async () => {
      const res = await fetch(apiUrl("/api/goals/recommend"));
      if (!res.ok) throw new Error("Failed to load goals overview");
      const payload = await res.json();
      return {
        goals: payload.goals ?? [],
        completedGoals: payload.completedGoals ?? [],
        conflicts: payload.conflicts ?? [],
        monthlyCapacityLabel: payload.monthlyCapacityLabel,
        totalRecommendedMonthlyContributionLabel: payload.totalRecommendedMonthlyContributionLabel,
        emergencyFund: payload.emergencyFund ?? null,
      };
    },
    { force, ttlMs: 30_000 },
  );
}

export default function PlanScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ sub?: string }>();
  const [sub, setSub] = useState<PlanSub>(
    params.sub === "goals" || params.sub === "simulator" ? params.sub : "ef",
  );
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [addGoalTrigger, setAddGoalTrigger] = useState(0);

  const [prevSubParam, setPrevSubParam] = useState(params.sub);
  if (params.sub !== prevSubParam) {
    setPrevSubParam(params.sub);
    if (params.sub === "ef" || params.sub === "goals" || params.sub === "simulator") {
      setSub(params.sub);
    }
  }

  const load = useCallback(async (force = false) => {
    try {
      const data = await fetchOverview(force);
      setOverview(data);
    } catch {
      // Preserve last loaded overview on transient error.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void load(true);
  }, [load]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader
        title="Plan"
        showProfile
        rightAction={
          sub === "goals" ? (
            <HeaderCircleButton
              primary
              icon="plus"
              label="New goal"
              onPress={() => setAddGoalTrigger((n) => n + 1)}
            />
          ) : undefined
        }
      />
      <View style={styles.container}>
        <SegmentedTabs
          value={sub}
          onChange={setSub}
          tabs={[
            { id: "ef", label: "Safety" },
            { id: "goals", label: "Goals" },
            { id: "simulator", label: "What-If" },
          ]}
        />
        <SwipeTabPager
          tabs={PLAN_TABS}
          value={sub}
          onChange={setSub}
          renderTab={(id) =>
            id === "ef" ? (
              <SafetyTab
                ef={overview?.emergencyFund}
                loading={loading}
                refreshing={refreshing}
                onRefresh={handleRefresh}
                onUpdated={() => void load(true)}
              />
            ) : id === "goals" ? (
              <GoalsTab
                goals={overview?.goals ?? []}
                completedGoals={overview?.completedGoals ?? []}
                conflicts={overview?.conflicts ?? []}
                monthlyCapacityLabel={overview?.monthlyCapacityLabel}
                totalRecommendedLabel={overview?.totalRecommendedMonthlyContributionLabel}
                addTrigger={addGoalTrigger}
                loading={loading}
                refreshing={refreshing}
                onRefresh={handleRefresh}
                onUpdated={() => void load(true)}
              />
            ) : (
              <SimulatorTab />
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

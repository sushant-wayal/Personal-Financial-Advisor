import React from "react";
import { useRouter } from "expo-router";
import { BudgetsTab } from "../money/BudgetsTab";

export function BudgetsView({ addTrigger = 0 }: { addTrigger?: number }) {
  const router = useRouter();
  return (
    <BudgetsTab
      addTrigger={addTrigger}
      onJumpToTransactions={(categoryName) =>
        router.push({
          pathname: "/transactions",
          params: { sub: "ledger", category: categoryName, dateRange: "this_month" },
        })
      }
    />
  );
}

export type GoalMilestone = {
  label: string;
  thresholdPct: number;
  achieved: boolean;
  amount: number;
  amountLabel: string;
};

export type Goal = {
  id: string;
  title: string;
  status?: "ACTIVE" | "COMPLETED" | string | null;
  completedAt?: string | null;
  targetAmount: number;
  currentAmount: number;
  spentAmount?: number;
  spentAmountLabel?: string | null;
  resultantTargetAmount?: number;
  resultantTargetAmountLabel?: string | null;
  progressPct?: number;
  monthlyTarget?: number | null;
  priority: number;
  currency?: string | null;
  targetDate?: string | null;
  notes?: string | null;
  targetAmountLabel?: string | null;
  currentAmountLabel?: string | null;
  monthsLeft?: number | null;
  recommendedMonthly?: number | null;
  recommendedMonthlyContribution?: number | null;
  recommendedMonthlyContributionLabel?: string | null;
  eta?: { months?: number | null; eta?: string | null } | string | null;
  milestones?: GoalMilestone[];
  nextMilestone?: GoalMilestone | null;
  requiredMonthly?: number | null;
  requiredMonthlyLabel?: string | null;
  health?: string | null;
  confidenceScore?: number | null;
  recommendations?: string[] | null;
};

export type EmergencyFundBreakdown = {
  windowStart: string;
  windowEnd: string;
  recurringMonthlyCommitments: number;
  normalizedVariableMonthlyExpenses: number;
  normalizedBurnRate: number;
  essentialMonthlyBurnRate: number;
  actualMonthlySpendingReference: number;
  recurringItems: Array<{
    id: string;
    merchant: string;
    category: string;
    interval: string;
    amount: number;
    monthlyEquivalent: number;
    isEssential: boolean;
    source: "confirmed" | "detected" | "manual_tx";
    occurrenceCount: number;
    lastSeen: string;
  }>;
  variableCategoryBreakdown: Array<{ category: string; monthlyAverage: number }>;
  excludedSummary: Array<{
    reason: string;
    label: string;
    totalAmount: number;
    count: number;
  }>;
  totalExcludedAmount: number;
  reviewCandidates: Array<{
    txId: string;
    merchant: string;
    amount: number;
    category: string;
    timestamp: string;
    reasonCode: string;
    reasonLabel: string;
    suggestedAction: string;
  }>;
  confidence: {
    level: "HIGH" | "MEDIUM" | "LOW";
    score: number;
    historyMonths: number;
    fallbackUsed: boolean;
    reasons: string[];
  };
};

export type EmergencyFundData = {
  targetMonths: number;
  avgMonthlyExpenses: number;
  targetAmount: number;
  savedAmount: number;
  progressPct: number;
  shortfall: number;
  monthsToComplete: number | null;
  estimatedCompletionDate: string | null;
  isComplete: boolean;
  monthlyCapacity: number;
  efStrategy?: string;
  efRatio?: number;
  goalsRatio?: number;
  tier?: number;
  efMonthlyDrip?: number;
  availableGoalCapacity?: number;
  efBreakdown?: EmergencyFundBreakdown;
};

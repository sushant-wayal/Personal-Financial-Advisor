/**
 * proactiveIntelligence/types.ts — TypeScript definitions for proactive orchestration and direct notification dispatch.
 */

export interface ActionableIntelligenceReport {
  sessionDate: string;
  hasStockAction: boolean;
  stockBuyCount: number;
  stockSellCount: number;
  stockHighlights: string[];

  hasIpoAction: boolean;
  bestIpoSymbol: string | null;
  bestIpoExpectedGain: number | null;
  bestIpoVerdict: string | null;

  hasMonthlyMfAction: boolean;
  monthlyInvestableTotal: number | null;
  monthlyStockCredit: number | null;

  notificationDispatched: boolean;
  notificationTitle?: string;
  notificationBody?: string;
  notificationRoute?: string;
  additionalAlertsSent?: number;
  alertCategories?: string[];
}

export type NotificationCategoryId =
  | "SUBSCRIPTION_RENEWAL"
  | "RECURRING_DUE"
  | "RECEIVABLE_DUE"
  | "STOCK_SIGNAL"
  | "IPO_ALERT"
  | "MONTHLY_PLAN"
  | "LOW_CONFIDENCE_TX"
  | "GMAIL_WATCH";

export interface DirectNotificationPayload {
  title: string;
  body: string;
  route: string; // e.g. "/wealth?sub=stocks&tab=recs", "/transactions?sub=recurring"
  categoryId?: NotificationCategoryId;
  channelId?: string;
  metadata?: Record<string, any>;
}

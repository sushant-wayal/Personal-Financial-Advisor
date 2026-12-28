import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";
import { apiPost } from "./apiClient";
import { clearClientCache } from "./clientCache";

// Configure how notifications should be handled when app is open in foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// Category identifiers must NOT contain ':' or '-' per expo-notifications docs.
const NOTIFICATION_CATEGORIES: Array<{
  id: string;
  actions: Notifications.NotificationAction[];
}> = [
  {
    id: "SUBSCRIPTION_RENEWAL",
    actions: [
      { identifier: "PAUSE_SUB", buttonTitle: "Pause Sub", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "Review", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "RECURRING_DUE",
    actions: [
      { identifier: "MARK_PAID", buttonTitle: "Mark Paid", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "View", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "RECEIVABLE_DUE",
    actions: [
      { identifier: "MARK_RECEIVED", buttonTitle: "Mark Received", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "View", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "STOCK_SIGNAL",
    actions: [
      { identifier: "SKIP_STOCK", buttonTitle: "Skip", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "Trade", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "IPO_ALERT",
    actions: [
      { identifier: "MARK_IPO_APPLIED", buttonTitle: "Mark Applied", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "View IPO", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "MONTHLY_PLAN",
    actions: [
      { identifier: "OPEN", buttonTitle: "Invest Now", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "LOW_CONFIDENCE_TX",
    actions: [
      { identifier: "APPROVE_TX", buttonTitle: "Looks Good", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "Review", options: { opensAppToForeground: true } },
    ],
  },
  {
    id: "GMAIL_WATCH",
    actions: [
      { identifier: "RENEW_WATCH", buttonTitle: "Renew Now", options: { opensAppToForeground: false } },
      { identifier: "OPEN", buttonTitle: "Settings", options: { opensAppToForeground: true } },
    ],
  },
];

const QUICK_ACTION_IDS = new Set([
  "PAUSE_SUB",
  "MARK_PAID",
  "MARK_RECEIVED",
  "SKIP_STOCK",
  "MARK_IPO_APPLIED",
  "APPROVE_TX",
  "RENEW_WATCH",
]);

export async function registerNotificationCategoriesAsync(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    await Promise.all(
      NOTIFICATION_CATEGORIES.map((cat) =>
        Notifications.setNotificationCategoryAsync(cat.id, cat.actions),
      ),
    );
  } catch (err) {
    console.warn("[pushNotifications] Failed to register notification categories:", err);
  }
}

export function parseNotificationRoute(rawRoute?: unknown): {
  pathname: string;
  params: Record<string, string>;
} | null {
  if (typeof rawRoute !== "string" || !rawRoute.trim()) return null;
  const trimmed = rawRoute.trim();
  const qIdx = trimmed.indexOf("?");
  const pathname = (qIdx === -1 ? trimmed : trimmed.slice(0, qIdx)) || "/";
  const params: Record<string, string> = {};

  if (qIdx !== -1) {
    const search = trimmed.slice(qIdx + 1);
    for (const pair of search.split("&")) {
      if (!pair) continue;
      const eqIdx = pair.indexOf("=");
      if (eqIdx === -1) continue;
      const key = decodeURIComponent(pair.slice(0, eqIdx));
      const val = decodeURIComponent(pair.slice(eqIdx + 1));
      if (key) params[key] = val;
    }
  }

  return { pathname, params };
}

type NavigateFn = (target: { pathname: string; params?: Record<string, string> }) => void;
type ToastFn = (message: string, tone?: "success" | "error") => void;

export async function handleNotificationResponse(
  response: Notifications.NotificationResponse,
  navigate: NavigateFn,
  showToast?: ToastFn,
): Promise<void> {
  const actionId = response.actionIdentifier;
  const data = (response.notification.request.content.data ?? {}) as Record<string, unknown>;

  if (QUICK_ACTION_IDS.has(actionId)) {
    try {
      const payload = await apiPost<{ ok?: boolean; message?: string }>("/api/notifications/action", {
        action: actionId,
        actionType: data.actionType,
        subscriptionId: data.subscriptionId,
        entityId: data.entityId,
        merchantKey: data.merchantKey,
        merchant: data.merchant,
        amount: data.amount,
        interval: data.interval,
        cycleKey: data.cycleKey,
        sessionDate: data.sessionDate,
        symbols: data.symbols,
        symbol: data.symbol,
        transactionId: data.transactionId,
      });
      clearClientCache();
      showToast?.(payload?.message || "Done", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Action failed";
      console.warn(`[pushNotifications] Quick action ${actionId} failed:`, msg);
      showToast?.(msg, "error");
    }
    return;
  }

  const parsed = parseNotificationRoute(data.route);
  if (parsed) {
    navigate(Object.keys(parsed.params).length > 0 ? parsed : { pathname: parsed.pathname });
  }
}

/**
 * Requests push notification permission, registers interactive categories, and registers
 * the device's Expo push token with the North backend (stored in AIMemory as 'expo_push_token').
 */
export async function registerForPushNotificationsAsync(): Promise<string | null> {
  // Push notifications only apply to native mobile devices (iOS / Android)
  if (Platform.OS === "web") {
    return null;
  }

  // Skip Expo Go so notifications always belong to the standalone North app, not Expo Go.
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    console.info("[pushNotifications] Skipping push token registration inside Expo Go.");
    return null;
  }

  if (!Device.isDevice) {
    console.info("[pushNotifications] Push notifications require a physical device.");
    return null;
  }

  try {
    await registerNotificationCategoriesAsync();

    // 1. Check existing permissions
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    // 2. Request permission if not already granted
    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      console.warn("[pushNotifications] Push notification permission denied by user.");
      return null;
    }

    // 3. Configure Android notification channel
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "North Proactive Intel",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#22d3ee",
      });
    }

    // 4. Resolve EAS Project ID
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId ??
      "307c8512-73eb-4e2e-bb6b-6f9bf6b73ebf";

    // 5. Fetch device's Expo Push Token
    const tokenResponse = await Notifications.getExpoPushTokenAsync({
      projectId,
    });
    const token = tokenResponse.data;

    // 6. Register token with backend so morning crons can push directly to this device
    if (token) {
      await apiPost("/api/notifications/register-token", { expoPushToken: token });
      console.info(`[pushNotifications] Registered device push token with backend: ${token.slice(0, 15)}...`);
    }

    return token;
  } catch (err) {
    console.warn("[pushNotifications] Failed to obtain/register Expo push token:", err);
    return null;
  }
}

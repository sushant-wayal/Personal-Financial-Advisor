import { Stack, useRouter } from "expo-router";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as NavigationBar from "expo-navigation-bar";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Font from "expo-font";
import { AppState, Platform, View } from "react-native";
import MaterialSymbolsOutlined from "../../assets/fonts/MaterialSymbolsOutlined.ttf";
import HankenGrotesk from "../../assets/fonts/HankenGrotesk[wght].ttf";
import InterFont from "../../assets/fonts/Inter[opsz,wght].ttf";
import JetBrainsMono from "../../assets/fonts/JetBrainsMono[wght].ttf";
import FloatingBottomNav from "../components/FloatingBottomNav";
import AdvisorOverlay from "../components/advisor/AdvisorOverlay";
import { AdvisorProvider } from "../providers/AdvisorProvider";
import { AlertProvider } from "../providers/AlertProvider";
import { ThemeProvider, useTheme } from "../providers/ThemeProvider";
import { ToastProvider, useToast } from "../components/ui/NorthPrimitives";
import { AppBootstrapSkeleton } from "../components/LoadingSkeleton";
import { CurrencyProvider, DEFAULT_CURRENCY_CODE, normalizeCurrencyCode } from "../providers/CurrencyProvider";
import { UserProfileProvider } from "../providers/UserProfileProvider";
import { apiGet } from "../lib/apiClient";
import { fetchCachedValue } from "../lib/clientCache";
import { handleNotificationResponse, registerForPushNotificationsAsync } from "../lib/pushNotifications";

type ProfilePayload = {
  profile?: {
    ownerName?: string | null;
    currency?: string | null;
  };
  ok?: boolean;
  error?: string;
};

async function fetchProfile(force = false) {
  return fetchCachedValue(
    "app:profile-summary",
    async () => {
      try {
        const payload = await apiGet<ProfilePayload>("/api/profile");
        if (payload.ok === false) {
          return { currencyCode: DEFAULT_CURRENCY_CODE, ownerName: "" };
        }
        return {
          currencyCode: normalizeCurrencyCode(payload.profile?.currency),
          ownerName: payload.profile?.ownerName ?? "",
        };
      } catch {
        return { currencyCode: DEFAULT_CURRENCY_CODE, ownerName: "" };
      }
    },
    { force },
  );
}

function AppShell() {
  const router = useRouter();
  const { showToast } = useToast();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const handledResponseIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (Platform.OS === "android") {
      void NavigationBar.setButtonStyleAsync(isDark ? "light" : "dark").catch(() => {});
    }
  }, [isDark]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const navigate = (target: { pathname: string; params?: Record<string, string> }) => {
      router.push(target as Parameters<typeof router.push>[0]);
    };
    const processResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
      if (handledResponseIds.current.has(key)) return;
      handledResponseIds.current.add(key);
      void handleNotificationResponse(response, navigate, (msg, tone) => showToast(msg, tone));
    };

    void Notifications.getLastNotificationResponseAsync().then(processResponse).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(processResponse);
    return () => sub.remove();
  }, [router, showToast]);

  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <View style={{ flex: 1, backgroundColor: colors.bgCanvas }}>
        <View style={{ flex: 1 }}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.bgCanvas },
              animation: "fade",
            }}
          />
          <FloatingBottomNav />
        </View>
        {insets.bottom > 0 ? (
          <View style={{ height: insets.bottom, backgroundColor: colors.bgCanvas, zIndex: 100 }} />
        ) : null}
        <AdvisorOverlay />
      </View>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const [currencyCode, setCurrencyCode] = useState(DEFAULT_CURRENCY_CODE);
  const [ownerName, setOwnerName] = useState("");

  const loadFonts = useCallback(async () => {
    try {
      await Font.loadAsync({
        "Material Symbols Outlined": MaterialSymbolsOutlined,
        "Hanken Grotesk": HankenGrotesk,
        Inter: InterFont,
        "JetBrains Mono": JetBrainsMono,
      });
    } catch {
      // Fall back to system font gracefully.
    } finally {
      setFontsLoaded(true);
      try {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        global.MATERIAL_SYMBOLS_LOADED = true;
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    void loadFonts();
  }, [loadFonts]);

  useEffect(() => {
    void registerForPushNotificationsAsync();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void registerForPushNotificationsAsync();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const nextProfile = await fetchProfile();
      if (!mounted) return;
      setCurrencyCode(nextProfile.currencyCode);
      setOwnerName(nextProfile.ownerName);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  if (!fontsLoaded) {
    return (
      <SafeAreaProvider>
        <ThemeProvider>
          <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: "#131314" }}>
            <AppBootstrapSkeleton />
          </SafeAreaView>
        </ThemeProvider>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <CurrencyProvider initialCurrencyCode={currencyCode}>
          <UserProfileProvider initialOwnerName={ownerName}>
            <AdvisorProvider>
              <ToastProvider>
                <AlertProvider>
                  <AppShell />
                </AlertProvider>
              </ToastProvider>
            </AdvisorProvider>
          </UserProfileProvider>
        </CurrencyProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

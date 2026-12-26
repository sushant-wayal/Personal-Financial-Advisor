import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { apiUrl } from "../lib/apiBaseUrl";
import { clearClientCache } from "../lib/clientCache";
import { useTheme } from "../providers/ThemeProvider";
import { useAlert } from "../providers/AlertProvider";
import { NorthHeader } from "../components/NorthHeader";
import { GeminiAmbientGlow, TonalCard, useToast } from "../components/ui/NorthPrimitives";
import { SettingsSkeleton } from "../components/ui/NorthSkeletons";

type GmailStatus = {
  connected: boolean;
  watchActive: boolean;
  watchExpired: boolean;
  watchExpiration?: string | null;
  renewalError?: string | null;
};

export default function SendersSettingsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const { showError, showWarning } = useAlert();

  const [senders, setSenders] = useState<string[]>([]);
  const [gmailStatus, setGmailStatus] = useState<GmailStatus | null>(null);
  const [newSender, setNewSender] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [renewing, setRenewing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [sRes, stRes] = await Promise.allSettled([
        fetch(apiUrl("/api/gmail/senders")).then((r) => r.json()),
        fetch(apiUrl("/api/gmail/status")).then((r) => r.json()),
      ]);
      if (sRes.status === "fulfilled" && Array.isArray(sRes.value?.senders)) {
        setSenders(sRes.value.senders);
      }
      if (stRes.status === "fulfilled" && typeof stRes.value?.connected === "boolean") {
        setGmailStatus(stRes.value as GmailStatus);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const addSender = () => {
    const clean = newSender.trim().toLowerCase();
    if (!clean) return;
    if (senders.includes(clean)) {
      showWarning("Already Added", "This sender is already in your allowed list.");
      return;
    }
    setSenders((prev) => [...prev, clean]);
    setNewSender("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(apiUrl("/api/gmail/senders"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senders }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Failed to save senders");
      clearClientCache();
      showToast("Senders saved", "success");
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch(apiUrl("/api/gmail/sync"), { method: "POST" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Sync failed");
      clearClientCache();
      const count = json?.processed?.length ?? json?.messageIds?.length ?? 0;
      showToast(`Synced ${count} messages`, "success");
    } catch (e) {
      showError("Sync Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  };

  const handleRenewWatch = async () => {
    setRenewing(true);
    try {
      const res = await fetch(apiUrl("/api/gmail/watch/renew"), { method: "POST" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Watch renewal failed");
      showToast("Gmail watch renewed", "success");
      void load();
    } catch (e) {
      showError("Renewal Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setRenewing(false);
    }
  };

  const statusColor = !gmailStatus?.connected
    ? colors.neg
    : gmailStatus.watchActive
      ? colors.pos
      : colors.warn;
  const statusLabel = !gmailStatus
    ? "Status unavailable"
    : !gmailStatus.connected
      ? "Not connected"
      : gmailStatus.watchActive
        ? "Connected · Watch active"
        : "Connected · Watch expired";
  const expiryText = gmailStatus?.watchExpiration
    ? new Date(gmailStatus.watchExpiration).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
    : null;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader title="Gmail Senders" showBack onBack={() => router.back()} showAsk={false} />
      {loading ? (
        <SettingsSkeleton />
      ) : (
        <KeyboardAwareScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          enableOnAndroid
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
              tintColor={colors.accent}
            />
          }
        >
          <TonalCard style={styles.card}>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, fontWeight: "600", flex: 1 }}>
                {statusLabel}
              </Text>
              {expiryText ? (
                <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11 }}>
                  until {expiryText}
                </Text>
              ) : null}
            </View>
            {gmailStatus?.renewalError ? (
              <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 11 }}>
                {gmailStatus.renewalError}
              </Text>
            ) : null}
            <Text style={{ color: colors.textSecondary, fontFamily: "Inter", fontSize: 12, lineHeight: 18 }}>
              Authorized email addresses for bank, mutual fund, and depository alert auto-parsing.
            </Text>
            <View style={styles.actionRow}>
              <Pressable
                disabled={syncing}
                onPress={() => void handleSync()}
                style={[styles.secBtn, { backgroundColor: colors.bgElevated, flex: 1 }]}
              >
                {syncing ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                    Sync Now
                  </Text>
                )}
              </Pressable>
              {gmailStatus?.connected ? (
                <Pressable
                  disabled={renewing}
                  onPress={() => void handleRenewWatch()}
                  style={[styles.secBtn, { backgroundColor: colors.bgElevated, flex: 1 }]}
                >
                  {renewing ? (
                    <ActivityIndicator size="small" color={colors.textPrimary} />
                  ) : (
                    <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                      Renew Watch
                    </Text>
                  )}
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => void Linking.openURL(apiUrl("/api/auth/google/start"))}
                  style={[styles.secBtn, { backgroundColor: colors.ctaBg, flex: 1 }]}
                >
                  <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 12, fontWeight: "700" }}>
                    Connect Gmail
                  </Text>
                </Pressable>
              )}
            </View>
          </TonalCard>

          <View style={styles.addRow}>
            <TextInput
              value={newSender}
              onChangeText={setNewSender}
              placeholder="alerts@bank.com"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              keyboardType="email-address"
              style={[styles.input, { backgroundColor: colors.bgSurface, color: colors.textPrimary }]}
            />
            <Pressable onPress={addSender} style={[styles.addBtn, { backgroundColor: colors.ctaBg }]}>
              <Feather name="plus" size={18} color={colors.ctaText} />
            </Pressable>
          </View>

          <TonalCard style={styles.listCard}>
            {senders.length === 0 ? (
              <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12, padding: 18, textAlign: "center" }}>
                No senders added yet.
              </Text>
            ) : (
              senders.map((email, idx) => (
                <View
                  key={email}
                  style={[
                    styles.row,
                    idx < senders.length - 1
                      ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                      : null,
                  ]}
                >
                  <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13, flex: 1 }} numberOfLines={1}>
                    {email}
                  </Text>
                  <Pressable onPress={() => setSenders((p) => p.filter((x) => x !== email))} style={{ padding: 4 }}>
                    <Feather name="x" size={16} color={colors.neg} />
                  </Pressable>
                </View>
              ))
            )}
          </TonalCard>

          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                Save Senders
              </Text>
            )}
          </Pressable>
        </KeyboardAwareScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 14 },
  card: { padding: 18, gap: 12 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  actionRow: { flexDirection: "row", gap: 8 },
  addRow: { flexDirection: "row", gap: 8 },
  input: { flex: 1, height: 46, borderRadius: 23, paddingHorizontal: 16, fontFamily: "Inter", fontSize: 13 },
  addBtn: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  listCard: { overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
  secBtn: { height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  primaryBtn: { height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
});

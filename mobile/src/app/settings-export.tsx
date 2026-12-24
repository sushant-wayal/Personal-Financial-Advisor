import React, { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { apiUrl } from "../lib/apiBaseUrl";
import { useTheme } from "../providers/ThemeProvider";
import { NorthHeader } from "../components/NorthHeader";
import { GeminiAmbientGlow, TonalCard, useToast } from "../components/ui/NorthPrimitives";

export default function ExportSettingsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { showToast } = useToast();

  const [status, setStatus] = useState<"idle" | "exporting" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const exportContext = async () => {
    setStatus("exporting");
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/export-context"));
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Failed to export context.");
      }
      const fileName = data.filename || `financial-context-${Date.now()}.md`;
      const fileUri = `${FileSystem.cacheDirectory}${fileName}`;
      await FileSystem.writeAsStringAsync(fileUri, data.content, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: "text/markdown",
          dialogTitle: "Export Financial Context",
          UTI: "public.plain-text",
        });
      } else {
        await Share.share({ url: fileUri, title: fileName, message: data.content });
      }
      setStatus("done");
      showToast("Exported Markdown snapshot", "success");
      setTimeout(() => setStatus("idle"), 2500);
    } catch (e) {
      setStatus("error");
      setError(e instanceof Error ? e.message : "Export failed.");
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader title="Export Context" showBack onBack={() => router.back()} showAsk={false} />
      <ScrollView contentContainerStyle={styles.content}>
        <TonalCard style={styles.card}>
          <View style={[styles.iconBox, { backgroundColor: colors.accentSoft }]}>
            <Feather name="file-text" size={20} color={colors.accent} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Markdown Snapshot</Text>
          <Text style={[styles.desc, { color: colors.textSecondary }]}>
            Generates a structured snapshot of your profile, 90-day transactions, net worth, goals, budgets, and subscriptions for external AI models.
          </Text>
          {error ? <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 12 }}>{error}</Text> : null}
          <Pressable
            disabled={status === "exporting"}
            onPress={() => void exportContext()}
            style={[styles.primaryBtn, { backgroundColor: colors.ctaBg }]}
          >
            {status === "exporting" ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={{ color: colors.ctaText, fontFamily: "Inter", fontSize: 13, fontWeight: "700" }}>
                {status === "done" ? "Exported!" : "Export Financial Context"}
              </Text>
            )}
          </Pressable>
        </TonalCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40 },
  card: { padding: 20, gap: 14 },
  iconBox: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: "Hanken Grotesk", fontSize: 17, fontWeight: "600" },
  desc: { fontFamily: "Inter", fontSize: 13, lineHeight: 20 },
  primaryBtn: { height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", marginTop: 4 },
});

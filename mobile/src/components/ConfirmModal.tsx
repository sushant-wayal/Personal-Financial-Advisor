import React from "react";
import { View, Text, StyleSheet, Modal, Pressable, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useTheme } from "../providers/ThemeProvider";

export function ConfirmModal({
  visible,
  title,
  description,
  confirmText = "Delete",
  cancelText = "Cancel",
  loading = false,
  error = null,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  description: string | React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  loading?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <SafeAreaView style={[styles.overlay, { backgroundColor: colors.backdrop }]} edges={["top", "bottom"]}>
        <View style={[styles.card, { backgroundColor: colors.bgSurface }]}>
          <View style={[styles.iconWrap, { backgroundColor: colors.negSoft }]}>
            <Feather name="trash-2" size={20} color={colors.neg} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>{description}</Text>
          {error ? <Text style={[styles.error, { color: colors.neg }]}>{error}</Text> : null}
          <View style={styles.actions}>
            <Pressable
              disabled={loading}
              style={({ pressed }) => [
                styles.btn,
                { backgroundColor: colors.bgElevated, opacity: pressed ? 0.78 : 1 },
              ]}
              onPress={onCancel}
            >
              <Text style={[styles.cancelText, { color: colors.textPrimary }]}>{cancelText}</Text>
            </Pressable>
            <Pressable
              disabled={loading}
              style={({ pressed }) => [
                styles.btn,
                { backgroundColor: colors.negSoft, opacity: loading ? 0.65 : pressed ? 0.78 : 1 },
              ]}
              onPress={onConfirm}
            >
              {loading ? (
                <ActivityIndicator size="small" color={colors.neg} />
              ) : (
                <Text style={[styles.confirmText, { color: colors.neg }]}>{confirmText}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 28,
    padding: 24,
    alignItems: "center",
    gap: 10,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  title: {
    fontFamily: "Hanken Grotesk",
    fontSize: 18,
    fontWeight: "600",
    textAlign: "center",
  },
  body: {
    fontFamily: "Inter",
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
  },
  error: {
    fontFamily: "Inter",
    fontSize: 12,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
    width: "100%",
  },
  btn: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelText: {
    fontFamily: "Inter",
    fontSize: 13,
    fontWeight: "600",
  },
  confirmText: {
    fontFamily: "Inter",
    fontSize: 13,
    fontWeight: "600",
  },
});

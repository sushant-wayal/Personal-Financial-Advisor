import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, Modal, Pressable, Animated } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { AlertButton, AlertType } from "../providers/AlertProvider";
import { useTheme } from "../providers/ThemeProvider";

type CustomAlertModalProps = {
  visible: boolean;
  title: string;
  message?: string | React.ReactNode;
  type: AlertType;
  buttons: AlertButton[];
  onDismiss: () => void;
};

export function CustomAlertModal({
  visible,
  title,
  message,
  type = "info",
  buttons = [{ text: "OK" }],
  onDismiss,
}: CustomAlertModalProps) {
  const { colors } = useTheme();
  const [scaleAnim] = useState(() => new Animated.Value(0.94));
  const [opacityAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(opacityAnim, { toValue: 1, duration: 180, useNativeDriver: true }),
        Animated.spring(scaleAnim, { toValue: 1, friction: 8, tension: 70, useNativeDriver: true }),
      ]).start();
    } else {
      opacityAnim.setValue(0);
      scaleAnim.setValue(0.94);
    }
  }, [visible, opacityAnim, scaleAnim]);

  if (!visible) return null;

  const tone = (() => {
    switch (type) {
      case "success":
        return { icon: "check-circle" as const, fg: colors.pos, bg: colors.posSoft };
      case "warning":
        return { icon: "alert-triangle" as const, fg: colors.warn, bg: colors.warnSoft };
      case "error":
        return { icon: "alert-circle" as const, fg: colors.neg, bg: colors.negSoft };
      default:
        return { icon: "info" as const, fg: colors.accent, bg: colors.accentSoft };
    }
  })();

  const safeButtons = buttons.length > 0 ? buttons : [{ text: "OK" }];

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onDismiss} statusBarTranslucent>
      <SafeAreaView style={[styles.overlay, { backgroundColor: colors.backdrop }]} edges={["top", "bottom"]}>
        <Animated.View
          style={[
            styles.card,
            {
              backgroundColor: colors.bgSurface,
              opacity: opacityAnim,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          <View style={[styles.iconWrap, { backgroundColor: tone.bg }]}>
            <Feather name={tone.icon} size={22} color={tone.fg} />
          </View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          {message ? (
            typeof message === "string" ? (
              <Text style={[styles.message, { color: colors.textSecondary }]}>{message}</Text>
            ) : (
              message
            )
          ) : null}
          <View style={[styles.actions, safeButtons.length > 2 ? styles.actionsStack : null]}>
            {safeButtons.map((btn, idx) => {
              const isCancel = btn.style === "cancel";
              const isDestructive = btn.style === "destructive";
              return (
                <Pressable
                  key={`${btn.text}-${idx}`}
                  onPress={() => {
                    onDismiss();
                    btn.onPress?.();
                  }}
                  style={({ pressed }) => [
                    styles.btn,
                    safeButtons.length <= 2 ? { flex: 1 } : null,
                    {
                      backgroundColor: isDestructive
                        ? colors.negSoft
                        : isCancel
                          ? colors.bgElevated
                          : colors.ctaBg,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.btnText,
                      {
                        color: isDestructive
                          ? colors.neg
                          : isCancel
                            ? colors.textPrimary
                            : colors.ctaText,
                      },
                    ]}
                  >
                    {btn.text}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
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
    marginBottom: 2,
  },
  title: {
    fontFamily: "Hanken Grotesk",
    fontSize: 18,
    fontWeight: "600",
    textAlign: "center",
  },
  message: {
    fontFamily: "Inter",
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
    width: "100%",
  },
  actionsStack: {
    flexDirection: "column",
  },
  btn: {
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  btnText: {
    fontFamily: "Inter",
    fontSize: 13,
    fontWeight: "600",
  },
});

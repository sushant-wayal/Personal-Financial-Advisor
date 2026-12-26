import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { useLocalSearchParams, useRouter } from "expo-router";
import { NETWORTH_CONFIG, type FieldConfig } from "../../lib/networthConfig";
import {
  createNetWorth,
  deleteNetWorth,
  fetchNetWorth,
  updateNetWorth,
} from "../../lib/networthApi";
import { DatePickerModal, fullDateLabel, parseDateKey } from "../../components/DatePickerModal";
import { ConfirmModal } from "../../components/ConfirmModal";
import { formatIndianAmountInput, parseIndianAmountInput } from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import { NorthHeader } from "../../components/NorthHeader";
import { GeminiAmbientGlow, NorthSwitch, TonalCard, useToast } from "../../components/ui/NorthPrimitives";

export default function NetWorthFormScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { showToast } = useToast();
  const { showWarning, showError } = useAlert();

  const params = useLocalSearchParams<{ type: string; id?: string }>();
  const type = params.type;
  const id = params.id;
  const config = NETWORTH_CONFIG[type];

  const [form, setForm] = useState<Record<string, unknown>>(() =>
    !id && type === "ePFAccount"
      ? { interestCreditFrequency: "YEARLY", annualInterestCreditDate: "03-31" }
      : {},
  );
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [datePickerField, setDatePickerField] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !config) return;
    let active = true;
    fetchNetWorth()
      .then((data) => {
        if (!active) return;
        const bucket = config.category === "asset" ? data.assets : data.liabilities;
        const items = bucket?.[type] ?? [];
        const item = items.find((i) => i.id === id);
        if (!item) return;

        const initForm: Record<string, unknown> = { ...item };
        if (type === "ePFAccount" && !initForm.interestCreditFrequency) {
          initForm.interestCreditFrequency = "YEARLY";
        }
        for (const f of config.fields) {
          if (f.type === "date" && f.name !== "annualInterestCreditDate" && initForm[f.name]) {
            const raw = String(initForm[f.name]);
            initForm[f.name] = /^\d{4}-\d{2}-\d{2}/.test(raw)
              ? raw.slice(0, 10)
              : new Date(raw).toISOString().split("T")[0];
          }
        }
        setForm(initForm);
      })
      .catch((e) => showError("Load Failed", e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [id, config, type, showError]);

  if (!config) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
        <NorthHeader title="Account" showBack onBack={() => router.back()} showAsk={false} />
        <View style={styles.emptyWrap}>
          <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 13 }}>
            Invalid account type.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const handleChange = (name: string, value: unknown) => {
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const isFieldHidden = (field: FieldConfig) =>
        type === "ePFAccount" &&
        field.name === "annualInterestCreditDate" &&
        form.interestCreditFrequency === "MONTHLY";

      const payload: Record<string, unknown> = {};
      for (const field of config.fields) {
        if (isFieldHidden(field)) continue;
        const raw = form[field.name];
        if (raw === undefined || raw === null || raw === "") {
          if (field.required) {
            showWarning("Missing Field", `${field.label} is required.`);
            setSaving(false);
            return;
          }
          continue;
        }
        if (field.name === "annualInterestCreditDate") {
          const str = String(raw).trim();
          const match = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(str);
          const valid = match
            ? (() => {
                const [mm, dd] = str.split("-").map(Number);
                const d = new Date(Date.UTC(2024, mm - 1, dd));
                return d.getUTCMonth() === mm - 1 && d.getUTCDate() === dd;
              })()
            : false;
          if (!valid) {
            showWarning("Invalid Date", "Use MM-DD format, e.g. 03-31.");
            setSaving(false);
            return;
          }
          payload[field.name] = str;
          continue;
        }
        if (field.type === "number") {
          const parsed = Number(parseIndianAmountInput(String(raw)));
          if (!Number.isFinite(parsed)) {
            showWarning("Invalid Number", `${field.label} must be a valid number.`);
            setSaving(false);
            return;
          }
          payload[field.name] = parsed;
        } else if (field.type === "date") {
          payload[field.name] = new Date(String(raw)).toISOString();
        } else {
          payload[field.name] = raw;
        }
      }

      if (id) {
        await updateNetWorth(type, id, payload);
        showToast(`${config.label} updated`, "success");
      } else {
        await createNetWorth(type, payload);
        showToast(`${config.label} added`, "success");
      }
      router.back();
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!id) return;
    setSaving(true);
    try {
      await deleteNetWorth(type, id);
      setDeleteOpen(false);
      showToast(`${config.label} removed`);
      router.back();
    } catch (e) {
      setDeleteOpen(false);
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const renderField = (field: FieldConfig) => {
    const val = form[field.name];

    if (field.type === "boolean") {
      return (
        <View key={field.name} style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              {field.label}
              {field.required ? " *" : ""}
            </Text>
            {field.description ? (
              <Text style={[styles.desc, { color: colors.textMuted }]}>{field.description}</Text>
            ) : null}
          </View>
          <NorthSwitch value={Boolean(val)} onValueChange={(v) => handleChange(field.name, v)} />
        </View>
      );
    }

    if (field.type === "select") {
      return (
        <View key={field.name} style={styles.fieldBlock}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            {field.label}
            {field.required ? " *" : ""}
          </Text>
          {field.description ? (
            <Text style={[styles.desc, { color: colors.textMuted }]}>{field.description}</Text>
          ) : null}
          <View style={styles.optionsWrap}>
            {(field.options ?? []).map((opt) => {
              const active = val === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => handleChange(field.name, opt.value)}
                  style={[
                    styles.optPill,
                    { backgroundColor: active ? colors.accentContainer : colors.bgElevated },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? colors.accentContainerText : colors.textSecondary,
                      fontFamily: "Inter",
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      );
    }

    if (field.type === "date") {
      const displayDate =
        field.name === "annualInterestCreditDate" && val
          ? (() => {
              const parsed = parseDateKey(`${new Date().getFullYear()}-${String(val)}`);
              return parsed
                ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(parsed)
                : String(val);
            })()
          : val
            ? fullDateLabel(String(val))
            : "Select date";
      return (
        <View key={field.name} style={styles.fieldBlock}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            {field.label}
            {field.required ? " *" : ""}
          </Text>
          {field.description ? (
            <Text style={[styles.desc, { color: colors.textMuted }]}>{field.description}</Text>
          ) : null}
          <Pressable
            onPress={() => setDatePickerField(field.name)}
            style={[styles.input, { backgroundColor: colors.bgElevated, justifyContent: "center" }]}
          >
            <Text style={{ color: val ? colors.textPrimary : colors.textMuted, fontFamily: "Inter", fontSize: 14 }}>
              {displayDate}
            </Text>
          </Pressable>
        </View>
      );
    }

    const isNumeric = field.type === "number";
    const displayVal =
      val === undefined || val === null
        ? ""
        : isNumeric
          ? formatIndianAmountInput(String(val))
          : String(val);

    return (
      <View key={field.name} style={styles.fieldBlock}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          {field.label}
          {field.required ? " *" : ""}
        </Text>
        {field.description ? (
          <Text style={[styles.desc, { color: colors.textMuted }]}>{field.description}</Text>
        ) : null}
        <TextInput
          value={displayVal}
          onChangeText={(t) => handleChange(field.name, isNumeric ? parseIndianAmountInput(t) : t)}
          placeholder={`Enter ${field.label.toLowerCase()}`}
          placeholderTextColor={colors.textMuted}
          keyboardType={isNumeric ? "decimal-pad" : "default"}
          style={[
            styles.input,
            { backgroundColor: colors.bgElevated, color: colors.textPrimary },
            isNumeric ? { fontVariant: ["tabular-nums"] } : null,
          ]}
        />
      </View>
    );
  };

  const visibleFields = config.fields.filter(
    (field) =>
      !(
        type === "ePFAccount" &&
        field.name === "annualInterestCreditDate" &&
        form.interestCreditFrequency === "MONTHLY"
      ),
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      <GeminiAmbientGlow intensity="hero" style={{ height: 400 }} />
      <NorthHeader
        title={`${id ? "Edit" : "Add"} ${config.label}`}
        showBack
        onBack={() => router.back()}
        showAsk={false}
      />

      <KeyboardAwareScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        enableOnAndroid
        extraScrollHeight={24}
      >
        <TonalCard style={styles.formCard}>{visibleFields.map(renderField)}</TonalCard>

        <Pressable
          disabled={saving}
          onPress={() => void handleSave()}
          style={[styles.primaryBtn, { backgroundColor: colors.ctaBg, opacity: saving ? 0.65 : 1 }]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={colors.ctaText} />
          ) : (
            <Text style={[styles.primaryBtnText, { color: colors.ctaText }]}>
              {id ? "Save Changes" : `Save ${config.label}`}
            </Text>
          )}
        </Pressable>

        {id ? (
          <Pressable
            onPress={() => setDeleteOpen(true)}
            style={[styles.deleteBtn, { backgroundColor: colors.negSoft }]}
          >
            <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 13, fontWeight: "600" }}>
              Remove {config.label}
            </Text>
          </Pressable>
        ) : null}
      </KeyboardAwareScrollView>

      <DatePickerModal
        visible={Boolean(datePickerField)}
        hideYear={datePickerField === "annualInterestCreditDate"}
        initialDate={
          datePickerField && form[datePickerField]
            ? datePickerField === "annualInterestCreditDate"
              ? `${new Date().getFullYear()}-${String(form[datePickerField])}`
              : String(form[datePickerField])
            : undefined
        }
        onClose={() => setDatePickerField(null)}
        onSelect={(dateKey) => {
          if (datePickerField) {
            handleChange(
              datePickerField,
              datePickerField === "annualInterestCreditDate" ? dateKey.slice(5) : dateKey,
            );
          }
          setDatePickerField(null);
        }}
      />

      <ConfirmModal
        visible={deleteOpen}
        title={`Remove ${config.label}`}
        description="This permanently deletes this balance sheet record."
        loading={saving}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40, gap: 14 },
  formCard: { padding: 18, gap: 14 },
  fieldBlock: { gap: 6 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  label: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  desc: { fontFamily: "Inter", fontSize: 11, lineHeight: 15 },
  input: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 14 },
  optionsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  optPill: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999 },
  primaryBtn: { height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: "Inter", fontSize: 14, fontWeight: "700" },
  deleteBtn: { height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});

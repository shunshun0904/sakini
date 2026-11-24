import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, font, radius, space } from "@/theme";

/** 画面の外枠（安全な領域の内側で、縦にスクロールする） */
export function Screen({
  children,
  refreshing,
  onRefresh,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing ?? false}
              onRefresh={onRefresh}
              tintColor={colors.brand}
            />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Brand() {
  return (
    <Text style={styles.brand} accessibilityRole="header">
      Sakini
    </Text>
  );
}

export function Title({ title, lead }: { title: string; lead?: string }) {
  return (
    <View style={styles.titleBox}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {lead ? <Text style={styles.lead}>{lead}</Text> : null}
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>;
}

type ButtonProps = {
  children: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "text";
};

export function Button({
  children,
  onPress,
  loading = false,
  disabled = false,
  variant = "primary",
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === "primary" && styles.buttonPrimary,
        variant === "secondary" && styles.buttonSecondary,
        variant === "text" && styles.buttonText,
        (pressed || inactive) && styles.buttonDimmed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === "primary" ? colors.white : colors.brand} />
      ) : (
        <Text
          style={[
            styles.buttonLabel,
            variant === "primary" ? styles.buttonLabelPrimary : styles.buttonLabelSecondary,
            variant === "text" && styles.buttonLabelText,
          ]}
        >
          {children}
        </Text>
      )}
    </Pressable>
  );
}

export function TextField({
  label,
  help,
  ...input
}: { label: string; help?: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={styles.input}
        {...input}
      />
      {help ? <Text style={styles.help}>{help}</Text> : null}
    </View>
  );
}

type Tone = "info" | "ok" | "warn" | "danger";

const TONES: Record<Tone, { background: string; text: string }> = {
  info: { background: colors.brandSoft, text: colors.brandStrong },
  ok: { background: colors.okSoft, text: colors.ok },
  warn: { background: colors.warnSoft, text: colors.warn },
  danger: { background: colors.dangerSoft, text: colors.danger },
};

export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
}) {
  const palette = TONES[tone];
  return (
    <View
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={[styles.notice, { backgroundColor: palette.background }]}
    >
      {title ? <Text style={[styles.noticeTitle, { color: palette.text }]}>{title}</Text> : null}
      {children ? (
        <Text style={[styles.noticeBody, { color: tone === "info" ? colors.ink : palette.text }]}>
          {children}
        </Text>
      ) : null}
    </View>
  );
}

/** 数を大きく見せる行（ホームの件数） */
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View style={styles.stat}>
      <View style={styles.statText}>
        <Text style={styles.statLabel}>{label}</Text>
        {note ? <Text style={styles.help}>{note}</Text> : null}
      </View>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.canvas },
  scroll: { padding: space.xl, gap: space.lg, paddingBottom: space.xxl * 2 },
  brand: { color: colors.brand, fontSize: 22, fontWeight: "800", letterSpacing: 0.5 },
  titleBox: { gap: space.sm },
  title: { color: colors.ink, fontSize: font.title, fontWeight: "800", lineHeight: 32 },
  lead: { color: colors.muted, fontSize: font.body, lineHeight: 22 },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
  },
  muted: { color: colors.muted, fontSize: font.small, lineHeight: 20 },
  button: {
    minHeight: 52,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
  },
  buttonPrimary: { backgroundColor: colors.brand },
  buttonSecondary: {
    backgroundColor: colors.surface,
    borderColor: colors.brand,
    borderWidth: 1.5,
  },
  buttonText: { minHeight: 44, backgroundColor: "transparent" },
  buttonDimmed: { opacity: 0.6 },
  buttonLabel: { fontSize: font.lead, fontWeight: "700" },
  buttonLabelPrimary: { color: colors.white },
  buttonLabelSecondary: { color: colors.brandStrong },
  buttonLabelText: { textDecorationLine: "underline", fontWeight: "600" },
  field: { gap: space.sm },
  label: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  input: {
    minHeight: 52,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.lg,
    fontSize: 17,
    color: colors.ink,
  },
  help: { color: colors.muted, fontSize: font.small, lineHeight: 19 },
  notice: { borderRadius: radius.md, padding: space.lg, gap: space.xs },
  noticeTitle: { fontSize: font.body, fontWeight: "700" },
  noticeBody: { fontSize: font.body, lineHeight: 22 },
  stat: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingVertical: space.xs,
  },
  statText: { flex: 1, gap: 2 },
  statLabel: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  statValue: { color: colors.brand, fontSize: 26, fontWeight: "800" },
});

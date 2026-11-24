import {
  createContext,
  useCallback,
  useContext,
  useRef,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, font, radius, space } from "@/theme";

const ScrollToTopContext = createContext<() => void>(() => {});

/** 画面のいちばん上へ戻す（質問票の段を進めたときなど）。Screen の中で使う */
export function useScrollToTop(): () => void {
  return useContext(ScrollToTopContext);
}

/** 画面の外枠（安全な領域の内側で、縦にスクロールする）。footer は画面の下に固定する（「いいね」など） */
export function Screen({
  children,
  refreshing,
  onRefresh,
  footer,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  footer?: ReactNode;
}) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, []);
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ScrollView
        ref={scrollRef}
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
        <ScrollToTopContext.Provider value={scrollToTop}>{children}</ScrollToTopContext.Provider>
      </ScrollView>
      {footer}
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
  /** danger：取り消せない操作（退会など） */
  variant?: "primary" | "secondary" | "text" | "danger";
};

export function Button({
  children,
  onPress,
  loading = false,
  disabled = false,
  variant = "primary",
}: ButtonProps) {
  const inactive = disabled || loading;
  const filled = variant === "primary" || variant === "danger";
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
        variant === "danger" && styles.buttonDanger,
        (pressed || inactive) && styles.buttonDimmed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={filled ? colors.white : colors.brand} />
      ) : (
        <Text
          style={[
            styles.buttonLabel,
            filled ? styles.buttonLabelPrimary : styles.buttonLabelSecondary,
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
  error,
  ...input
}: { label: string; help?: string; error?: string | null } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...input}
        style={[
          styles.input,
          input.multiline ? styles.inputMultiline : null,
          error ? styles.inputError : null,
        ]}
      />
      {error ? (
        <Text style={styles.fieldError} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      {help ? <Text style={styles.help}>{help}</Text> : null}
    </View>
  );
}

/**
 * 入力欄の名前・説明・誤りの文言（中身は children。一覧から選ぶ欄や画像の欄に使う）。
 * 説明は中身の前に出す（撮影の注意などを、撮る前に読んでもらう）
 */
export function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {help ? <Text style={styles.help}>{help}</Text> : null}
      {children}
      {error ? (
        <Text style={styles.fieldError} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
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

/** 見出し（設定の区切りなど） */
export function SectionTitle({ children }: { children: string }) {
  return (
    <Text style={styles.sectionTitle} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** 前の画面へ戻るリンク（画面の上部） */
export function BackLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}へ戻る`}
      onPress={onPress}
      hitSlop={space.md}
      style={({ pressed }) => [styles.backLink, pressed && styles.buttonDimmed]}
    >
      <Text style={styles.backLinkLabel}>‹ {label}</Text>
    </Pressable>
  );
}

/** 切り替えの行（名前・説明・スイッチ）。カードの中に並べる */
export function SwitchRow({
  label,
  description,
  value,
  disabled = false,
  onValueChange,
}: {
  label: string;
  description: string;
  value: boolean;
  disabled?: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <View style={[styles.row, disabled && styles.rowDisabled]}>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.help}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={description}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ true: colors.brand, false: colors.line }}
        thumbColor={colors.white}
      />
    </View>
  );
}

/** 小さな文字のボタン（通報・報告を開くなど、目立たせたくない操作） */
export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={space.sm}>
      <Text style={styles.textLink}>{label}</Text>
    </Pressable>
  );
}

/** 押すと別の画面やブラウザを開く行。カードの中に並べる */
export function LinkRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.buttonDimmed]}
    >
      <Text style={[styles.rowLabel, styles.rowText]}>{label}</Text>
      <Text style={styles.rowChevron}>›</Text>
    </Pressable>
  );
}

/**
 * チェック。tone="danger" は取り消せない操作の確認（「理解しました」など）、"brand" は同意など。
 * description を渡すと、名前の下に説明を出す
 */
export function Checkbox({
  label,
  description,
  checked,
  onChange,
  tone = "danger",
  disabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  tone?: "danger" | "brand";
  disabled?: boolean;
}) {
  const brand = tone === "brand";
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={[styles.checkRow, disabled && styles.rowDisabled]}
    >
      <View
        style={[
          styles.checkBox,
          brand && styles.checkBoxBrand,
          checked && (brand ? styles.checkBoxBrandOn : styles.checkBoxOn),
        ]}
      >
        {checked ? <Text style={styles.checkMark}>✓</Text> : null}
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.body, description ? styles.rowLabel : null]}>{label}</Text>
        {description ? <Text style={styles.help}>{description}</Text> : null}
      </View>
    </Pressable>
  );
}

/** ひとつだけ選ぶ行（書類の種類など）。選んでいる行は色を付ける */
export function RadioRow({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.radioRow,
        selected && styles.radioRowOn,
        pressed && styles.buttonDimmed,
      ]}
    >
      <View style={[styles.radioDot, selected && styles.radioDotOn]}>
        {selected ? <View style={styles.radioDotInner} /> : null}
      </View>
      <Text style={[styles.body, styles.rowText]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 小さな丸いボタン（まとめて選ぶ範囲など）。onPress がなければ、ただの札（話し方の表示など）
 */
export function Chip({
  label,
  selected = false,
  onPress,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
}) {
  if (!onPress) {
    return (
      <View style={styles.tag}>
        <Text style={styles.tagLabel}>{label}</Text>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipOn,
        pressed && styles.buttonDimmed,
      ]}
    >
      <Text style={[styles.chipLabel, selected && styles.chipLabelOn]}>{label}</Text>
    </Pressable>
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
  buttonDanger: { backgroundColor: colors.danger },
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
  inputError: { borderColor: colors.danger },
  inputMultiline: {
    minHeight: 132,
    paddingTop: space.md,
    paddingBottom: space.md,
    textAlignVertical: "top",
    lineHeight: 24,
  },
  help: { color: colors.muted, fontSize: font.small, lineHeight: 19 },
  fieldError: { color: colors.danger, fontSize: font.small, fontWeight: "700" },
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
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  sectionTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  backLink: { alignSelf: "flex-start", paddingVertical: space.xs },
  backLinkLabel: { color: colors.brandStrong, fontSize: font.body, fontWeight: "700" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    minHeight: 48,
    paddingVertical: space.xs,
  },
  rowDisabled: { opacity: 0.5 },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { color: colors.ink, fontSize: font.body, fontWeight: "700" },
  rowChevron: { color: colors.muted, fontSize: 22 },
  textLink: { color: colors.muted, fontSize: font.small, textDecorationLine: "underline" },
  checkRow: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  checkBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  checkBoxOn: { backgroundColor: colors.danger },
  checkBoxBrand: { borderColor: colors.brand },
  checkBoxBrandOn: { backgroundColor: colors.brand },
  checkMark: { color: colors.white, fontSize: 15, fontWeight: "800" },
  chip: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  chipOn: { borderColor: colors.brand, backgroundColor: colors.brand },
  chipLabel: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  chipLabelOn: { color: colors.white },
  tag: {
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.brandSoft,
  },
  tagLabel: { color: colors.brandStrong, fontSize: 12 },
  radioRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  radioRowOn: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  radioDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: "center",
    justifyContent: "center",
  },
  radioDotOn: { borderColor: colors.brand },
  radioDotInner: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.brand },
});

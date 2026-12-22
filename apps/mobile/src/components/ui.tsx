import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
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
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bubbles } from "./bubbles";
import { InsideTabs } from "./tab-bar";
import { OnPhoto, PhraseText, Text } from "./text";
import { fontFamily } from "@/fonts";
import type { BackdropPhoto } from "@/lib/backdrops";
import {
  brandGradient,
  columnStyle,
  font,
  makeStyles,
  radius,
  space,
  useColors,
  type Palette,
} from "@/theme";

const ScrollToTopContext = createContext<() => void>(() => {});

/** 画面のいちばん上へ戻す（質問票の段を進めたときなど）。Screen の中で使う */
export function useScrollToTop(): () => void {
  return useContext(ScrollToTopContext);
}

const NO_PHOTOS: readonly BackdropPhoto[] = [];

const BackdropContext = createContext<(photos: readonly BackdropPhoto[]) => void>(() => {});

/**
 * 画面の背景に、写真を入れたシャボン玉を浮かべる（質問票の架空の人物の写真。設計判断 136・173）。
 * Screen の中で使い、外れると消える。photos は、同じ並びなら同じ配列を渡す（lib/backdrops.ts の backdropPhotos）
 */
export function useScreenBackdrop(photos: readonly BackdropPhoto[]): void {
  const setBackdrop = useContext(BackdropContext);
  useEffect(() => {
    setBackdrop(photos);
    return () => setBackdrop(NO_PHOTOS);
  }, [setBackdrop, photos]);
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
  const colors = useColors();
  const styles = useStyles();
  // タブの中では、下の安全な領域はタブが受け持つ
  const inTabs = useContext(InsideTabs);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const [photos, setPhotos] = useState<readonly BackdropPhoto[]>(NO_PHOTOS);
  const onPhoto = photos.length > 0;
  return (
    <SafeAreaView style={styles.safe} edges={inTabs ? ["top"] : ["top", "bottom"]}>
      {/* 画面の上のほうに、ティールの光がにじむ（Web のオーロラに合わせる。設計判断 116） */}
      <LinearGradient
        pointerEvents="none"
        colors={[colors.auroraTop, colors.canvas]}
        style={styles.aurora}
      />
      {/* 質問票では、写真を入れたシャボン玉を浮かべる。写真の上の文字には、ふちを付ける（OnPhoto。設計判断 162・173） */}
      {onPhoto ? <Bubbles photos={photos} /> : null}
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
        <ScrollToTopContext.Provider value={scrollToTop}>
          <BackdropContext.Provider value={setPhotos}>
            <OnPhoto.Provider value={onPhoto}>{children}</OnPhoto.Provider>
          </BackdropContext.Provider>
        </ScrollToTopContext.Provider>
      </ScrollView>
      {footer}
    </SafeAreaView>
  );
}

export function Brand() {
  const styles = useStyles();
  return (
    <Text style={styles.brand} accessibilityRole="header">
      Sakini
    </Text>
  );
}

export function Title({ title, lead }: { title: string; lead?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.titleBox}>
      <PhraseText style={styles.title} accessibilityRole="header">
        {title}
      </PhraseText>
      {lead ? <Text style={styles.lead}>{lead}</Text> : null}
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const styles = useStyles();
  // カードには地があるので、写真の上でも文字にふちを付けない（設計判断 162）
  return (
    <View style={styles.card}>
      <OnPhoto.Provider value={false}>{children}</OnPhoto.Provider>
    </View>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.muted}>{children}</Text>;
}

type ButtonProps = {
  children: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  /** danger：取り消せない操作（退会など） */
  variant?: "primary" | "secondary" | "text" | "danger";
  /** 文字の前に置く絵（ログインのボタンの公式のロゴ。設計判断 261）。読み上げには渡さないものだけにする */
  icon?: ReactNode;
};

export function Button({
  children,
  icon,
  onPress,
  loading = false,
  disabled = false,
  variant = "primary",
}: ButtonProps) {
  const colors = useColors();
  const styles = useStyles();
  const onPhoto = useContext(OnPhoto);
  const inactive = disabled || loading;
  const filled = variant === "primary" || variant === "danger";
  // 塗りの上の文字：主はティールの上の白、取り消せない操作は赤の上の文字の色（ダークでは濃い色）
  const onFill = variant === "danger" ? colors.onDanger : colors.white;
  const label = (
    <PhraseText
      style={[
        styles.buttonLabel,
        filled ? { color: onFill } : styles.buttonLabelSecondary,
        variant === "text" && styles.buttonLabelText,
        icon ? styles.buttonLabelWithIcon : null,
      ]}
    >
      {children}
    </PhraseText>
  );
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
      {variant === "primary" ? (
        // 主のボタンは、ティールから水色へのグラデーション
        <LinearGradient
          pointerEvents="none"
          colors={brandGradient(colors)}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {loading ? (
        <ActivityIndicator color={filled ? onFill : colors.brandText} />
      ) : (
        // 塗りとすりガラスのボタンには地があるので、写真の上でも文字にふちを付けない（設計判断 162）
        <OnPhoto.Provider value={variant === "text" && onPhoto}>
          {icon ? (
            <View style={styles.buttonWithIcon}>
              {icon}
              {label}
            </View>
          ) : (
            label
          )}
        </OnPhoto.Provider>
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
  const colors = useColors();
  const styles = useStyles();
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
  const styles = useStyles();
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

/** お知らせの種類ごとの色（明暗に合わせる） */
function tonePalette(colors: Palette, tone: Tone): { background: string; text: string } {
  switch (tone) {
    case "info":
      return { background: colors.brandSoft, text: colors.brandStrong };
    case "ok":
      return { background: colors.okSoft, text: colors.ok };
    case "warn":
      return { background: colors.warnSoft, text: colors.warn };
    case "danger":
      return { background: colors.dangerSoft, text: colors.danger };
  }
}

export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();
  const palette = tonePalette(colors, tone);
  return (
    <View
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={[styles.notice, { backgroundColor: palette.background }]}
    >
      {title ? (
        <PhraseText style={[styles.noticeTitle, { color: palette.text }]}>{title}</PhraseText>
      ) : null}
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
  const styles = useStyles();
  return (
    <PhraseText style={styles.sectionTitle} accessibilityRole="header">
      {children}
    </PhraseText>
  );
}

/** 前の画面へ戻るリンク（画面の上部） */
export function BackLink({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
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

/** 切り替えの行（名前・あれば説明・スイッチ）。カードの中に並べる */
export function SwitchRow({
  label,
  description,
  value,
  disabled = false,
  onValueChange,
}: {
  label: string;
  /** 名前だけで分からないときの1行 */
  description?: string;
  value: boolean;
  disabled?: boolean;
  onValueChange: (value: boolean) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={[styles.row, disabled && styles.rowDisabled]}>
      <View style={styles.rowText}>
        <PhraseText style={styles.rowLabel}>{label}</PhraseText>
        {description ? <Text style={styles.help}>{description}</Text> : null}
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
export function TextLink({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={space.sm}
      style={({ pressed }) => (pressed || disabled) && styles.buttonDimmed}
    >
      <PhraseText style={styles.textLink}>{label}</PhraseText>
    </Pressable>
  );
}

/** 押すと別の画面やブラウザを開く行。カードの中に並べる */
export function LinkRow({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.buttonDimmed]}
    >
      <PhraseText labelled style={[styles.rowLabel, styles.rowText]}>
        {label}
      </PhraseText>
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
  const colors = useColors();
  const styles = useStyles();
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
        {checked ? (
          <Text style={[styles.checkMark, !brand && { color: colors.onDanger }]}>✓</Text>
        ) : null}
      </View>
      <View style={styles.rowText}>
        <PhraseText labelled style={[styles.body, description ? styles.rowLabel : null]}>
          {label}
        </PhraseText>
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
  const styles = useStyles();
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
      <PhraseText labelled style={[styles.body, styles.rowText]}>
        {label}
      </PhraseText>
    </Pressable>
  );
}

/**
 * 小さな丸いボタン（まとめて選ぶ範囲など）。onPress がなければ、ただの札（話し方の表示など）
 */
export function Chip({
  label,
  selected = false,
  disabled = false,
  onPress,
}: {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}) {
  const styles = useStyles();
  if (!onPress) {
    return (
      <View style={styles.tag}>
        <PhraseText style={styles.tagLabel}>{label}</PhraseText>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipOn,
        (pressed || disabled) && styles.buttonDimmed,
      ]}
    >
      <PhraseText labelled style={[styles.chipLabel, selected && styles.chipLabelOn]}>
        {label}
      </PhraseText>
    </Pressable>
  );
}

/** 数を大きく見せる行（ホームの件数） */
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <View style={styles.statText}>
        <PhraseText style={styles.statLabel}>{label}</PhraseText>
        {note ? <Text style={styles.help}>{note}</Text> : null}
      </View>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.canvas },
  aurora: { position: "absolute", top: 0, left: 0, right: 0, height: 360 },
  // 大きい画面では、中身をスマホの幅で中央に置く（背景の光とシャボン玉は画面いっぱい。設計判断 187）
  scroll: { ...columnStyle, padding: space.xl, gap: space.lg, paddingBottom: space.xxl * 2 },
  // ロゴは欧文のセリフ（設計判断 155）
  brand: {
    color: colors.brandText,
    fontFamily: fontFamily.display,
    fontSize: 28,
    letterSpacing: 3,
  },
  titleBox: { gap: space.sm },
  // 見出しは字間を広めに（Web の h1〜h3 と同じ 0.06em。設計判断 155）
  title: {
    color: colors.ink,
    fontSize: font.title,
    fontWeight: "800",
    lineHeight: 32,
    letterSpacing: font.title * 0.06,
  },
  lead: { color: colors.muted, fontSize: font.body, lineHeight: 22 },
  // すりガラスの代わりに、半透明の面と、ティールの光のにじむ影
  card: {
    backgroundColor: colors.glass,
    borderColor: colors.glassLine,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.card,
    padding: space.lg,
    gap: space.md,
    shadowColor: colors.glow1,
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  muted: { color: colors.muted, fontSize: font.small, lineHeight: 20 },
  button: {
    minHeight: 52,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
    overflow: "hidden",
  },
  buttonPrimary: { backgroundColor: colors.brand },
  buttonSecondary: {
    backgroundColor: colors.glass,
    borderColor: colors.brand,
    borderWidth: 1.5,
  },
  buttonText: { minHeight: 44, backgroundColor: "transparent" },
  buttonDanger: { backgroundColor: colors.danger },
  buttonDimmed: { opacity: 0.6 },
  buttonWithIcon: { flexDirection: "row", alignItems: "center", gap: space.md },
  buttonLabelWithIcon: { flexShrink: 1 },
  buttonLabel: { fontSize: font.lead, fontWeight: "700", letterSpacing: font.lead * 0.1 },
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
    fontFamily: fontFamily.regular,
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
  statValue: { color: colors.brandText, fontSize: 26, fontWeight: "800" },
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
}));

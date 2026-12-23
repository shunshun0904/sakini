import {
  GOOGLE_LOGIN_TEXT,
  LINE_LOGIN_TEXT,
  OAUTH_DIVIDER_TEXT,
  OAUTH_LOGIN_TEXT,
  type OAuthLoginProvider,
} from "@sakini/shared";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import type { OAuthSignInResult } from "@/lib/oauth-sign-in";
import { font, makeStyles, radius, space, useColors } from "@/theme";
import { LastLoginMark } from "./last-login";
import { PhraseText, Text } from "./text";
import { Button, Notice } from "./ui";

/** 公式のアイコン（設計判断 261・262。Web の src/assets/login と同じ画像。同じものかは Web の oauth-icon.test.ts で確かめている） */
const LINE_ICON = require("../../assets/login/line.png");
const GOOGLE_LOGO = require("../../assets/login/google.png");
const FACEBOOK_LOGO = require("../../assets/login/facebook.png");
const X_LOGO_BLACK = require("../../assets/login/x-black.png");
const X_LOGO_WHITE = require("../../assets/login/x-white.png");

/**
 * ログインの画面の、ほかのサービスのアカウントでのログインのボタン（設計判断 210・212・213・214・215）。
 * Web と同じ文言と並び（メールの欄の下に「または」、LINE・Apple・Google・X・Facebook の順のボタン）。
 * LINE と Google は、それぞれの決めた色のボタン、ほかは控えめなボタン（Web と同じ）。LINE・Google・X・Facebook は、
 * 文字の前に公式のアイコンを置く（設計判断 261・262）。Apple は文字だけ。
 * - どれかを押している間は、どのボタンも押せない（ほかの操作の最中は disabled で止める）
 * - キャンセルしたときは何も出さない。失敗したときだけ、ボタンの上に赤い帯で知らせる（どのサービスかを文言で分ける）
 * - ログインできたら、セッションの変化（onAuthStateChange）で画面が進むので、ここでは何もしない
 * - 前回この端末でログインした方法のボタンの上に「前回のログイン」の札を付ける（並びは変えない。設計判断 216）
 */
export function OAuthSignInButtons({
  providers,
  signIn,
  disabled = false,
  onPendingChange,
  lastProvider = null,
}: {
  /** 出すボタン（出す順） */
  providers: readonly OAuthLoginProvider[];
  signIn: (provider: OAuthLoginProvider) => Promise<OAuthSignInResult>;
  /** メールの確認コードを送っている間など、ほかの操作の最中 */
  disabled?: boolean;
  /** 押してから結果が出るまでの間を、画面のほかの操作に知らせる */
  onPendingChange?: (pending: boolean) => void;
  /** 前回この端末でログインした方法（札を付ける。いま出さないボタンなら何もしない） */
  lastProvider?: OAuthLoginProvider | null;
}) {
  const styles = useStyles();
  const [pending, setPending] = useState<OAuthLoginProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 続けて2回押しても、ブラウザを2つ開かない（ボタンが押せなくなる前の2回目を止める）
  const running = useRef(false);

  async function start(provider: OAuthLoginProvider) {
    if (running.current) return;
    running.current = true;
    setError(null);
    setPending(provider);
    onPendingChange?.(true);
    let result: OAuthSignInResult;
    try {
      result = await signIn(provider);
    } catch {
      // signInWithOAuthProvider は例外を投げない作り。万一のときも、押し直せるように戻す
      result = { status: "failed", reason: "callback" };
    }
    running.current = false;
    setPending(null);
    onPendingChange?.(false);
    if (result.status === "failed") {
      const text = OAUTH_LOGIN_TEXT[provider];
      setError(result.reason === "start" ? text.startFailed : text.failed);
    }
  }

  if (providers.length === 0) return null;
  const locked = disabled || pending !== null;
  return (
    <View style={styles.section}>
      <Text style={styles.divider}>{OAUTH_DIVIDER_TEXT}</Text>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {providers.map((provider) => (
        <LastLoginMark key={provider} marked={provider === lastProvider}>
          {provider === "line" ? (
            <LineSignInButton
              onPress={() => void start(provider)}
              disabled={locked}
              busy={pending === provider}
            />
          ) : provider === "google" ? (
            <GoogleSignInButton
              onPress={() => void start(provider)}
              disabled={locked}
              busy={pending === provider}
            />
          ) : (
            <Button
              variant="secondary"
              icon={<OAuthIcon provider={provider} />}
              onPress={() => void start(provider)}
              loading={pending === provider}
              disabled={locked}
            >
              {OAUTH_LOGIN_TEXT[provider].button}
            </Button>
          )}
        </LastLoginMark>
      ))}
    </View>
  );
}

/**
 * 文字の前に置く、公式のロゴ（設計判断 261。Web の oauth-icon.tsx と同じ画像と大きさ）。形・色・縦横の比を変えない。
 * - Facebook は、丸ごとのロゴ（青い丸に白い f）を明暗とも同じ色で出す
 * - X は、明るい地に黒、暗い地に白のロゴを出す
 * 何のボタンかは文字で伝わるので、読み上げには渡さない
 */
function OAuthIcon({ provider }: { provider: OAuthLoginProvider }) {
  const styles = useStyles();
  const dark = useColorScheme() === "dark";
  if (provider === "facebook") {
    return (
      <Image
        testID="oauth-icon-facebook"
        accessible={false}
        source={FACEBOOK_LOGO}
        style={styles.facebookLogo}
      />
    );
  }
  if (provider === "x") {
    return (
      <Image
        testID="oauth-icon-x"
        accessible={false}
        source={dark ? X_LOGO_WHITE : X_LOGO_BLACK}
        style={styles.xLogo}
      />
    );
  }
  return null;
}

/**
 * 「LINEでログイン」のボタン（設計判断 212・261）。LINE のログインボタンのデザインガイドラインの色と状態に合わせる（Web と同じ）。
 * - 地は #06C755、文字は白。押すと黒の30%を重ねる（なぞる操作のない端末なので、なぞったときの10%はない）。重ねるのは
 *   地の上だけで、縦線・文字・アイコンはその上に置く（白のまま暗くしない）
 * - LINE のアイコンと文字の間の縦線は、黒の8%
 * - LINE のアイコンは、LINE が配る公式の画像をそのまま使い、形・縦横の比を変えない（44dp の素材の3倍の画像）
 * - 文字の左右は、アイコンの吹き出しの幅（33dp）以上あける。文字は改行せず、入らないときは縮める
 * - 押せないとき（ほかの操作の最中・ログインの途中）は、地を白に、文字とアイコンを #1E1E1E の20%に、ふちと縦線を
 *   #E5E5E5 の60%にする
 * - 色は LINE が決めたものなので、端末の明暗では替えない
 */
function LineSignInButton({
  onPress,
  disabled,
  busy,
}: {
  onPress: () => void;
  disabled: boolean;
  /** このボタンでログインしている途中 */
  busy: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.line, disabled && styles.lineDisabled]}
    >
      {({ pressed }) => (
        <>
          {pressed && !disabled ? <View pointerEvents="none" style={styles.linePressed} /> : null}
          <View style={styles.lineIconArea}>
            <Image
              testID="oauth-icon-line"
              accessible={false}
              source={LINE_ICON}
              style={[styles.lineIcon, disabled && styles.lineIconDisabled]}
            />
          </View>
          <View style={[styles.lineSeparator, disabled && styles.lineSeparatorDisabled]} />
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.lineLabel, disabled && styles.lineLabelDisabled]}
          >
            {LINE_LOGIN_TEXT.button}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/**
 * 「Googleアカウントで続ける」のボタン（設計判断 210・262）。Google のブランドの決まりの色と形に合わせる（Web と同じ）。
 * - 明るいとき：地 #FFFFFF・ふち #747775・文字 #1F1F1F。暗いとき：地 #131314・ふち #8E918F・文字 #E3E3E3
 * - G のロゴは標準の色のまま、公式の素材の大きさ（20dp）で出す。色・形・縦横の比を変えない
 * - 書体は、Android に入っている Roboto の Medium（決まりの Google Sans は、重くしないため足さない）
 * - 押すと、文字の色の12%を地の上だけに重ねる。ログインの途中は、文字の代わりに回る印を出す
 */
function GoogleSignInButton({
  onPress,
  disabled,
  busy,
}: {
  onPress: () => void;
  disabled: boolean;
  /** このボタンでログインしている途中 */
  busy: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.google, disabled && styles.googleDisabled]}
    >
      {({ pressed }) => (
        <>
          {pressed && !disabled ? <View pointerEvents="none" style={styles.googlePressed} /> : null}
          {busy ? (
            <ActivityIndicator color={colors.googleLoginText} />
          ) : (
            <>
              <Image
                testID="oauth-icon-google"
                accessible={false}
                source={GOOGLE_LOGO}
                style={styles.googleLogo}
              />
              <PhraseText style={styles.googleLabel}>{GOOGLE_LOGIN_TEXT.button}</PhraseText>
            </>
          )}
        </>
      )}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  section: { gap: space.md },
  divider: { color: colors.muted, fontSize: font.small, textAlign: "center" },
  line: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "stretch",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.lineLogin,
    backgroundColor: colors.lineLogin,
    overflow: "hidden",
  },
  lineDisabled: { backgroundColor: colors.white, borderColor: colors.lineLoginDisabledLine },
  lineIconArea: { width: 50, alignItems: "center", justifyContent: "center" },
  lineIcon: { width: 44, height: 44 },
  lineIconDisabled: { tintColor: colors.lineLoginDisabledText },
  lineSeparator: { width: 1, backgroundColor: colors.lineLoginSeparator },
  lineSeparatorDisabled: { backgroundColor: colors.lineLoginDisabledLine },
  lineLabel: {
    flex: 1,
    alignSelf: "center",
    paddingHorizontal: 36,
    color: colors.white,
    fontSize: font.lead,
    fontWeight: "700",
    textAlign: "center",
  },
  lineLabelDisabled: { color: colors.lineLoginDisabledText },
  google: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.googleLoginLine,
    backgroundColor: colors.googleLogin,
    overflow: "hidden",
  },
  googleDisabled: { opacity: 0.6 },
  googlePressed: { ...StyleSheet.absoluteFill, backgroundColor: colors.googleLoginPressed },
  googleLogo: { width: 20, height: 20 },
  googleLabel: {
    flexShrink: 1,
    color: colors.googleLoginText,
    fontFamily: Platform.OS === "android" ? "sans-serif-medium" : "System",
    fontSize: font.lead,
    fontWeight: "500",
  },
  facebookLogo: { width: 24, height: 24 },
  xLogo: { width: 20, height: 20 },
  linePressed: { ...StyleSheet.absoluteFill, backgroundColor: colors.lineLoginPressed },
}));

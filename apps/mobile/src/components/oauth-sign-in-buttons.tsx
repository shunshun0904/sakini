import {
  LINE_LOGIN_TEXT,
  OAUTH_DIVIDER_TEXT,
  OAUTH_LOGIN_TEXT,
  type OAuthLoginProvider,
} from "@sakini/shared";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { OAuthSignInResult } from "@/lib/oauth-sign-in";
import { font, makeStyles, radius, space } from "@/theme";
import { LastLoginMark } from "./last-login";
import { Text } from "./text";
import { Button, Notice } from "./ui";

/**
 * ログインの画面の、ほかのサービスのアカウントでのログインのボタン（設計判断 210・212・213・214・215）。
 * Web と同じ文言と並び（メールの欄の下に「または」、LINE・Apple・Google・X・Facebook の順のボタン）。
 * LINE は LINE の決めた色のボタン、Apple・Google・X・Facebook は文字だけの控えめなボタン（Web と同じ）。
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
          ) : (
            <Button
              variant="secondary"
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
 * 「LINEでログイン」のボタン（設計判断 212）。LINE のログインボタンのデザインガイドラインの色と状態に合わせる（Web と同じ）。
 * - 地は #06C755、文字は白。押すと黒の30%をボタン全体に重ねる（なぞる操作のない端末なので、なぞったときの10%はない）
 * - LINE のアイコンと文字の間の縦線は、黒の8%
 * - 押せないとき（ほかの操作の最中・ログインの途中）は、地を白に、文字を #1E1E1E の20%に、ふちと縦線を #E5E5E5 の60%にする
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
          <View style={[styles.lineSeparator, disabled && styles.lineSeparatorDisabled]} />
          <Text style={[styles.lineLabel, disabled && styles.lineLabelDisabled]}>
            {LINE_LOGIN_TEXT.button}
          </Text>
          {pressed && !disabled ? <View pointerEvents="none" style={styles.linePressed} /> : null}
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
  lineSeparator: { width: 1, backgroundColor: colors.lineLoginSeparator },
  lineSeparatorDisabled: { backgroundColor: colors.lineLoginDisabledLine },
  lineLabel: {
    flex: 1,
    alignSelf: "center",
    paddingHorizontal: space.xl,
    color: colors.white,
    fontSize: font.lead,
    fontWeight: "700",
    textAlign: "center",
  },
  lineLabelDisabled: { color: colors.lineLoginDisabledText },
  linePressed: { ...StyleSheet.absoluteFill, backgroundColor: colors.lineLoginPressed },
}));

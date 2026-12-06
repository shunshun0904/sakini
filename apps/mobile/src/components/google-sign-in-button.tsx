import { GOOGLE_LOGIN_TEXT } from "@sakini/shared";
import { useRef, useState } from "react";
import { View } from "react-native";
import type { GoogleSignInResult } from "@/lib/google-sign-in";
import { font, makeStyles, space } from "@/theme";
import { Text } from "./text";
import { Button, Notice } from "./ui";

/**
 * ログインの画面の「Googleアカウントで続ける」（設計判断 210）。Web と同じ文言と並び（メールの欄の下に「または」とボタン）。
 * - 押している間は、もう一度押せない（ほかの操作の最中は disabled で止める）
 * - キャンセルしたときは何も出さない。失敗したときだけ、ボタンの上に赤い帯で知らせる
 * - ログインできたら、セッションの変化（onAuthStateChange）で画面が進むので、ここでは何もしない
 */
export function GoogleSignInButton({
  signIn,
  disabled = false,
  onPendingChange,
}: {
  signIn: () => Promise<GoogleSignInResult>;
  /** メールの確認コードを送っている間など、ほかの操作の最中 */
  disabled?: boolean;
  /** 押してから結果が出るまでの間を、画面のほかの操作に知らせる */
  onPendingChange?: (pending: boolean) => void;
}) {
  const styles = useStyles();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 続けて2回押しても、ブラウザを2つ開かない（ボタンが押せなくなる前の2回目を止める）
  const running = useRef(false);

  async function start() {
    if (running.current) return;
    running.current = true;
    setError(null);
    setPending(true);
    onPendingChange?.(true);
    let result: GoogleSignInResult;
    try {
      result = await signIn();
    } catch {
      // signInWithGoogle は例外を投げない作り。万一のときも、押し直せるように戻す
      result = { status: "failed", reason: "callback" };
    }
    running.current = false;
    setPending(false);
    onPendingChange?.(false);
    if (result.status === "failed") {
      setError(
        result.reason === "start" ? GOOGLE_LOGIN_TEXT.startFailed : GOOGLE_LOGIN_TEXT.failed,
      );
    }
  }

  return (
    <View style={styles.section}>
      <Text style={styles.divider}>{GOOGLE_LOGIN_TEXT.divider}</Text>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button
        variant="secondary"
        onPress={() => void start()}
        loading={pending}
        disabled={disabled}
      >
        {GOOGLE_LOGIN_TEXT.button}
      </Button>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  section: { gap: space.md },
  divider: { color: colors.muted, fontSize: font.small, textAlign: "center" },
}));

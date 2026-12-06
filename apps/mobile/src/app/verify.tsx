import {
  LOGIN_CODE_MAX_LENGTH,
  LOGIN_TEXT,
  isLoginCodeFormat,
  verifyCodeErrorText,
} from "@sakini/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useCaptcha } from "@/components/captcha";
import { Brand, Button, Card, Muted, Notice, Screen, TextField, Title } from "@/components/ui";
import { CAPTCHA_ERROR_MESSAGE, normalizeCode, sendCodeErrorMessage } from "@/lib/auth-messages";
import { lastLogins } from "@/lib/last-login";
import { useServices } from "@/lib/services";

/**
 * 確認コードを入れてログインする。成功するとセッションが入り、ホームへ移る（src/app/_layout.tsx）。
 * ログインできたら、この端末にメールアドレスでログインしたことを覚える（設計判断 216）
 */
export default function VerifyScreen() {
  const { email } = useLocalSearchParams<{ email?: string }>();
  const { supabase, config } = useServices();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [pending, setPending] = useState(false);
  const [resending, setResending] = useState(false);
  // コードの送り直しにだけ使うので、押したときに確かめ始める（設計判断 109）
  const captcha = useCaptcha(config.captchaEnabled, config.webUrl, { lazy: true });

  if (!email) {
    return (
      <Screen>
        <Brand />
        <Notice tone="danger">メールアドレスを入力し直してください。</Notice>
        <Button onPress={() => router.replace("/login")}>メールアドレスを入力する</Button>
      </Screen>
    );
  }
  const address = email;

  async function verify() {
    const token = normalizeCode(code);
    if (!isLoginCodeFormat(token)) {
      setError(LOGIN_TEXT.codeFormat);
      return;
    }
    setError(null);
    setPending(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: address,
      token,
      type: "email",
    });
    setPending(false);
    // 確かめが続いて Supabase に止められた（429）ときは、時間をおくよう伝える（設計判断 183）
    if (verifyError) setError(verifyCodeErrorText(verifyError.status));
    else void lastLogins.record("email");
  }

  async function resend() {
    setError(null);
    setResent(false);
    setResending(true);
    let captchaToken: string | undefined;
    try {
      captchaToken = await captcha.request();
    } catch {
      setResending(false);
      setError(CAPTCHA_ERROR_MESSAGE);
      return;
    }
    const { error: sendError } = await supabase.auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: true, captchaToken },
    });
    setResending(false);
    if (sendError) setError(sendCodeErrorMessage(sendError.status, sendError.code));
    else setResent(true);
  }

  return (
    <Screen>
      <Brand />
      <Title title="確認コードを入力" lead={`${address} にメールを送りました。`} />
      <Card>
        <TextField
          label={LOGIN_TEXT.codeLabel}
          help={LOGIN_TEXT.codeHelp}
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={LOGIN_CODE_MAX_LENGTH}
          returnKeyType="done"
          onSubmitEditing={() => void verify()}
        />
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {resent ? <Notice tone="ok">メールを送り直しました。</Notice> : null}
        <Button onPress={() => void verify()} loading={pending}>
          ログインする
        </Button>
      </Card>
      <Muted>
        メールのボタンを押すと、ブラウザ（Web）でログインします。アプリでは確認コードを使ってください。
      </Muted>
      {captcha.view}
      <Button variant="text" onPress={() => void resend()} loading={resending}>
        コードを送り直す
      </Button>
      <Button variant="text" onPress={() => router.back()}>
        メールアドレスを入力し直す
      </Button>
    </Screen>
  );
}

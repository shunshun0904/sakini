import { router } from "expo-router";
import { useState } from "react";
import { z } from "zod";
import {
  BackLink,
  Brand,
  Button,
  Card,
  Muted,
  Notice,
  Screen,
  TextField,
  Title,
} from "@/components/ui";
import { useCaptcha } from "@/components/captcha";
import { CAPTCHA_ERROR_MESSAGE, passwordLoginErrorMessage } from "@/lib/auth-messages";
import { useServices } from "@/lib/services";

const emailSchema = z.email();

/**
 * 審査用のログイン（設計判断 76）。Google Play の審査では、ワンタイムコードを通らずに何度でも使える
 * ログイン情報が要るため、審査用アカウントだけパスワードで入れる（パスワードは運営が設定し、Play Console にだけ書く）。
 * 審査の人が読めるよう、英語を添える。成功するとセッションが入り、ホームへ移る（src/app/_layout.tsx）
 */
export default function ReviewLoginScreen() {
  const { supabase, config } = useServices();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // パスワードでのログインにも、ロボットによる操作でないことの確認が要る（設計判断 109）
  const captcha = useCaptcha(config.captchaEnabled, config.webUrl);

  async function signIn() {
    const address = email.trim();
    if (!emailSchema.safeParse(address).success || password.length === 0) {
      setError("メールアドレスとパスワードを入力してください。");
      return;
    }
    setError(null);
    setPending(true);
    let captchaToken: string | undefined;
    try {
      captchaToken = await captcha.request();
    } catch {
      setPending(false);
      setError(CAPTCHA_ERROR_MESSAGE);
      return;
    }
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: address,
      password,
      options: { captchaToken },
    });
    setPending(false);
    if (signInError) setError(passwordLoginErrorMessage(signInError.status, signInError.code));
  }

  return (
    <Screen>
      <BackLink label="確認コードでログイン" onPress={() => router.back()} />
      <Brand />
      <Title
        title="審査用のログイン（Reviewer sign-in）"
        lead="アプリの審査のための入口です。審査用アカウントのメールアドレスとパスワードを入れてください。ふだんは前の画面の確認コードでログインします。"
      />
      <Card>
        <TextField
          label="メールアドレス（Email）"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
        />
        <TextField
          label="パスワード（Password）"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void signIn()}
        />
        {captcha.view}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button onPress={() => void signIn()} loading={pending}>
          ログインする（Sign in）
        </Button>
      </Card>
      <Muted>For Google Play review only. Regular users sign in with the email code.</Muted>
    </Screen>
  );
}

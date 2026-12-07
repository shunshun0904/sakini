import {
  EMAIL_CHANGE_TEXT,
  LAST_LOGIN_TEXT,
  LOGIN_CODE_DIGITS,
  PATHS,
  lastLoginToShow,
  type OAuthLoginProvider,
} from "@sakini/shared";
import { router } from "expo-router";
import { useState } from "react";
import { z } from "zod";
import {
  Brand,
  Button,
  Card,
  Muted,
  Notice,
  Screen,
  TextField,
  TextLink,
  Title,
} from "@/components/ui";
import { useCaptcha } from "@/components/captcha";
import { HowItWorksLink } from "@/components/how-it-works-view";
import { LastLoginMark } from "@/components/last-login";
import { OAuthSignInButtons } from "@/components/oauth-sign-in-buttons";
import { PhaseFrame } from "@/components/phase-badge";
import { SignedOutNotice } from "@/components/signed-out-notice";
import { CAPTCHA_ERROR_MESSAGE, sendCodeErrorMessage } from "@/lib/auth-messages";
import { lastLogins, useLastLogin } from "@/lib/last-login";
import { oauthSignInProviders, signInWithOAuthProvider } from "@/lib/oauth-sign-in";
import { useServicePhase } from "@/lib/phase-notice";
import { useServices } from "@/lib/services";
import { openWebPage, webUrlFor } from "@/lib/web";

const emailSchema = z.email();

/**
 * 登録・ログイン：メールアドレスに確認コードを送る（パスワードは使わない）。
 * 設定が有効なら、LINE・Apple・Google・X・Facebook のアカウントでも続けられる（いまは Android だけ。設計判断 210・212・213・214・215）。
 * この端末で前回ログインした方法を、上の案内とその欄・ボタンの上の札で知らせる（いま使えない方法は出さない。設計判断 216）。
 * 下の「審査用のログイン」は、Google Play の審査用アカウントだけが使う（設計判断 76）
 */
export default function LoginScreen() {
  const { supabase, config } = useServices();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // LINE・Apple・Google・X・Facebook でログインしている間は、メールの確認コードを送らない（ブラウザから戻るまで）
  const [oauthPending, setOAuthPending] = useState(false);
  // ロボットによる操作でないことの確認（設計判断 109）。画面を開いたら確かめ始める
  const captcha = useCaptcha(config.captchaEnabled, config.webUrl);
  // 事前登録・β版なら、右上の帯と最初に1回だけのお知らせを出す（設計判断 140）
  const phase = useServicePhase(supabase);
  const providers = oauthSignInProviders(config);
  // 前回この端末でログインした方法（設計判断 216）
  const lastMethod = lastLoginToShow(useLastLogin(), providers);

  async function sendCode() {
    if (oauthPending) return;
    const address = email.trim();
    if (!emailSchema.safeParse(address).success) {
      setError("メールアドレスの形式が正しくありません。");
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
    const { error: sendError } = await supabase.auth.signInWithOtp({
      email: address,
      options: {
        shouldCreateUser: true,
        captchaToken,
        // メールのボタンを押したときは、Web でログインする
        emailRedirectTo: webUrlFor(
          config.webUrl,
          `/auth/confirm?next=${encodeURIComponent(PATHS.home)}`,
        ),
      },
    });
    setPending(false);
    if (sendError) {
      setError(sendCodeErrorMessage(sendError.status, sendError.code));
      return;
    }
    router.push({ pathname: "/verify", params: { email: address } });
  }

  async function signInWith(provider: OAuthLoginProvider) {
    const result = await signInWithOAuthProvider(supabase, config, provider);
    // ログインできたら、この端末に方法を覚える（設計判断 216）
    if (result.status === "signed-in") void lastLogins.record(provider);
    return result;
  }

  return (
    <PhaseFrame phase={phase}>
      <Screen>
        <Brand />
        <Title
          title="登録・ログイン"
          lead={`メールアドレスに届く${LOGIN_CODE_DIGITS}桁の確認コードで、登録とログインができます。パスワードは不要です。`}
        />
        <SignedOutNotice />
        {/* はじめての方へ：登録から本マッチングまでを絵で見せる（設計判断 221） */}
        <HowItWorksLink onPress={() => router.push("/how-it-works")} />
        {lastMethod ? <Notice>{LAST_LOGIN_TEXT.notice(lastMethod)}</Notice> : null}
        <LastLoginMark marked={lastMethod === "email"}>
          <Card>
            <TextField
              label="メールアドレス"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="send"
              onSubmitEditing={() => void sendCode()}
            />
            {captcha.view}
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Button onPress={() => void sendCode()} loading={pending} disabled={oauthPending}>
              確認コードを送る
            </Button>
          </Card>
        </LastLoginMark>
        <OAuthSignInButtons
          providers={providers}
          signIn={signInWith}
          disabled={pending}
          onPendingChange={setOAuthPending}
          lastProvider={lastMethod === "email" ? null : lastMethod}
        />
        <Muted>
          登録すると、次の画面で利用規約とプライバシーポリシーへの同意をお願いします。18歳未満の方はご利用いただけません。
        </Muted>
        <Muted>{EMAIL_CHANGE_TEXT.lost}</Muted>
        <TextLink
          label="お問い合わせ"
          onPress={() => void openWebPage(config.webUrl, PATHS.contact)}
        />
        <TextLink
          label="審査用のログイン（Reviewer sign-in）"
          onPress={() => router.push("/review-login")}
        />
      </Screen>
    </PhaseFrame>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  LOGIN_CODE_MAX_LENGTH,
  LOGIN_CODE_PATTERN,
  LOGIN_TEXT,
  OAUTH_DIVIDER_TEXT,
  OAUTH_LOGIN_TEXT,
  OAUTH_PROVIDER_ID,
  OAUTH_QUERY_PARAMS,
  type LoginMethod,
  type OAuthLoginProvider,
  verifyCodeErrorText,
} from "@sakini/shared";
import { Phrases } from "@/components/phrases";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextInput } from "@/components/ui/field";
import { useCaptcha } from "@/components/captcha";
import { rememberLoginInBrowser } from "@/lib/last-login";
import { CaptchaError } from "@/lib/captcha-waiter";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { LastLoginBadge } from "./last-login-badge";
import { GoogleLoginButton } from "./google-login-button";
import { LineLoginButton } from "./line-login-button";
import { OAuthIcon } from "./oauth-icon";

export function LoginForm({
  next,
  oauthProviders,
  lastMethod,
  siteUrl,
  turnstileSiteKey,
  nonce,
}: {
  next: string;
  /** メールの欄の下に出す、ほかのサービスのアカウントでのログインのボタン（設定で有効にしたものを、出す順に） */
  oauthProviders: readonly OAuthLoginProvider[];
  /** 前回ログインした方法（その入力の欄・ボタンの上に印を付ける。ボタンの並びは変えない。設計判断 216） */
  lastMethod: LoginMethod | null;
  siteUrl: string;
  /** CAPTCHA（Turnstile）のサイトキー。空なら確認なしで送る（設計判断 109） */
  turnstileSiteKey: string;
  /** CSP の nonce（Turnstile のスクリプトに付ける） */
  nonce?: string;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // ロボットによる操作でないことの確認（設計判断 109）。画面を開いたら確かめ始め、送るときにトークンを受け取る
  const captcha = useCaptcha(turnstileSiteKey, nonce);

  const origin = typeof window === "undefined" ? siteUrl : window.location.origin;

  async function sendLink(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    let captchaToken: string | undefined;
    try {
      // ボタンは確認を待たずに押せる。確認がまだなら、済むまで待ってから送る（設計判断 225）
      captchaToken = await captcha.request();
    } catch (requestError) {
      // 続けて押して前の待ちをやめたときは、あとの方に任せる
      if (requestError instanceof CaptchaError && requestError.reason === "superseded") return;
      // 確かめられなかったことは、captcha.view が「もう一度確かめる」と一緒に知らせる
      setPending(false);
      return;
    }
    const supabase = getSupabaseBrowserClient();
    const { error: signInError } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent(next)}`,
        captchaToken,
      },
    });
    setPending(false);
    // トークンは一度だけ使える。部品を置き直して、次に送るときのトークンを得る
    captcha.reload();
    if (signInError) {
      setError(
        signInError.code === "captcha_failed"
          ? "ロボットによる操作でないことを確かめられませんでした。もう一度お試しください。"
          : signInError.status === 429
            ? "メールの送信が続いたため、少し時間をおいてからお試しください。"
            : "メールを送れませんでした。メールアドレスを確認してください。",
      );
      return;
    }
    setSentTo(email);
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (!sentTo) return;
    setError(null);
    setPending(true);
    const supabase = getSupabaseBrowserClient();
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: sentTo,
      token: code.trim(),
      type: "email",
    });
    setPending(false);
    if (verifyError) {
      // 確かめが続いて Supabase に止められた（429）ときは、時間をおくよう伝える（設計判断 183）
      setError(verifyCodeErrorText(verifyError.status));
      return;
    }
    // ログインの画面に「前回はメールアドレスでログインしました。」と出す（設計判断 216）
    rememberLoginInBrowser("email");
    router.replace(next);
    router.refresh();
  }

  /** Google・LINE・X・Facebook・Apple のログインの画面へ移る（Supabase の入口を通る。PKCE の鍵はブラウザの Cookie に置かれる。設計判断 210・212・213・214・215） */
  async function signInWithOAuth(provider: OAuthLoginProvider) {
    setError(null);
    const supabase = getSupabaseBrowserClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: OAUTH_PROVIDER_ID[provider],
      options: {
        // via：ログインできずに戻ったとき、押したボタンのサービスの名前で知らせる（/auth/callback）
        redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}&via=${provider}`,
        // Google はアカウントを毎回選んでもらう（アプリと同じ）
        queryParams: { ...OAUTH_QUERY_PARAMS[provider] },
      },
    });
    if (oauthError) setError(OAUTH_LOGIN_TEXT[provider].startFailed);
  }

  if (sentTo) {
    return (
      <div className="space-y-4">
        <Alert tone="ok" title="メールを送りました">
          {sentTo} に届いたメールのボタンを押すと、ログインできます。
        </Alert>
        <Card>
          <form method="post" onSubmit={verifyCode} className="space-y-4">
            <Field id="code" label="確認コードでログインする" help={LOGIN_TEXT.codeHelp}>
              <TextInput
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern={LOGIN_CODE_PATTERN}
                maxLength={LOGIN_CODE_MAX_LENGTH}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </Field>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Button type="submit" loading={pending}>
              ログインする
            </Button>
          </form>
        </Card>
        <button
          type="button"
          className="w-full text-center text-sm text-muted underline"
          onClick={() => {
            setSentTo(null);
            setCode("");
            setError(null);
          }}
        >
          メールアドレスを入力し直す
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        {lastMethod === "email" ? <LastLoginBadge /> : null}
        <Card>
          <form method="post" onSubmit={sendLink} className="space-y-4">
            <Field id="email" label="メールアドレス">
              <TextInput
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>
            {captcha.view}
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Button type="submit" loading={pending}>
              ログイン用のリンクを送る
            </Button>
          </form>
        </Card>
      </div>

      {oauthProviders.length > 0 ? (
        <div className="space-y-3">
          <p className="text-center text-sm text-muted">{OAUTH_DIVIDER_TEXT}</p>
          {oauthProviders.map((provider) => (
            <div key={provider}>
              {lastMethod === provider ? <LastLoginBadge /> : null}
              {provider === "line" ? (
                <LineLoginButton onClick={() => void signInWithOAuth(provider)} />
              ) : provider === "google" ? (
                <GoogleLoginButton onClick={() => void signInWithOAuth(provider)} />
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void signInWithOAuth(provider)}
                >
                  <OAuthIcon provider={provider} />
                  <Phrases text={OAUTH_LOGIN_TEXT[provider].button} />
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : null}

      <p className="text-sm text-muted">18歳未満の方はご利用いただけません。</p>
    </div>
  );
}

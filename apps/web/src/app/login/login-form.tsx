"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextInput } from "@/components/ui/field";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

export function LoginForm({
  next,
  googleEnabled,
  siteUrl,
}: {
  next: string;
  googleEnabled: boolean;
  siteUrl: string;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const origin = typeof window === "undefined" ? siteUrl : window.location.origin;

  async function sendLink(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const supabase = getSupabaseBrowserClient();
    const { error: signInError } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent(next)}`,
      },
    });
    setPending(false);
    if (signInError) {
      setError(
        signInError.status === 429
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
      setError("確認コードが正しくないか、有効期限が切れています。");
      return;
    }
    router.replace(next);
    router.refresh();
  }

  async function signInWithGoogle() {
    setError(null);
    const supabase = getSupabaseBrowserClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (oauthError) setError("Googleでのログインを始められませんでした。");
  }

  if (sentTo) {
    return (
      <div className="space-y-4">
        <Alert tone="ok" title="メールを送りました">
          {sentTo} に届いたメールのボタンを押すと、ログインできます。
        </Alert>
        <Card>
          <form onSubmit={verifyCode} className="space-y-4">
            <Field
              id="code"
              label="確認コードでログインする"
              help="メールに記載の6桁のコードを入力してください。"
            >
              <TextInput
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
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
      <Card>
        <form onSubmit={sendLink} className="space-y-4">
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
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button type="submit" loading={pending}>
            ログイン用のリンクを送る
          </Button>
        </form>
      </Card>

      {googleEnabled ? (
        <div className="space-y-3">
          <p className="text-center text-sm text-muted">または</p>
          <Button type="button" variant="secondary" onClick={signInWithGoogle}>
            Googleアカウントで続ける
          </Button>
        </div>
      ) : null}

      <p className="text-sm text-muted">
        登録すると、次の画面で利用規約とプライバシーポリシーへの同意をお願いします。18歳未満の方はご利用いただけません。
      </p>
    </div>
  );
}

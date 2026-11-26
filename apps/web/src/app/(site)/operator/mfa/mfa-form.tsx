"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { PATHS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextInput } from "@/components/ui/field";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

type Mode =
  | { kind: "loading" }
  | { kind: "enroll"; factorId: string; qrCode: string; secret: string }
  | { kind: "verify"; factorId: string };

const FRIENDLY_NAME = "Sakiniの管理画面";

/** 認証アプリの登録（初回）と、6桁のコードの確認 */
export function MfaForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      const mfa = getSupabaseBrowserClient().auth.mfa;
      const { data, error: listError } = await mfa.listFactors();
      if (listError) {
        if (!cancelled)
          setError("二要素認証の準備ができませんでした。ページを開き直してください。");
        return;
      }
      const verified = data.totp.find((f) => f.status === "verified");
      if (verified) {
        if (!cancelled) setMode({ kind: "verify", factorId: verified.id });
        return;
      }
      // 途中でやめた登録は消してから、新しく登録する
      for (const factor of data.all) {
        if (factor.factor_type === "totp" && factor.status === "unverified") {
          await mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data: enrolled, error: enrollError } = await mfa.enroll({
        factorType: "totp",
        friendlyName: FRIENDLY_NAME,
      });
      if (cancelled) return;
      if (enrollError || !enrolled) {
        setError("認証アプリの登録を始められませんでした。ページを開き直してください。");
        return;
      }
      setMode({
        kind: "enroll",
        factorId: enrolled.id,
        qrCode: enrolled.totp.qr_code,
        secret: enrolled.totp.secret,
      });
    }
    void start();
    return () => {
      cancelled = true;
    };
  }, []);

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (mode.kind === "loading") return;
    setPending(true);
    setError(null);
    const { error: verifyError } = await getSupabaseBrowserClient().auth.mfa.challengeAndVerify({
      factorId: mode.factorId,
      code: code.trim(),
    });
    if (verifyError) {
      setError("コードが違うか、期限が切れています。認証アプリの最新のコードを入力してください。");
      setPending(false);
      return;
    }
    router.replace(PATHS.admin);
    router.refresh();
  }

  if (mode.kind === "loading") {
    return error ? (
      <Alert tone="danger">{error}</Alert>
    ) : (
      <p className="text-muted">準備しています…</p>
    );
  }

  return (
    <form method="post" onSubmit={verify} className="space-y-6">
      {mode.kind === "enroll" ? (
        <Card className="space-y-4">
          <p className="text-sm">
            1. 認証アプリ（Google Authenticator、Microsoft Authenticator
            など）で、このQRコードを読み取ってください。
          </p>
          {/* QRコードは Supabase Auth が返す SVG のデータURL */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={mode.qrCode}
            alt="二要素認証の登録用のQRコード"
            className="mx-auto size-48 rounded-xl bg-white p-2"
          />
          <p className="text-sm text-muted">
            読み取れないときは、このキーを入力してください：
            <code
              data-testid="totp-secret"
              className="mt-1 block break-all rounded-lg bg-canvas px-3 py-2 text-ink"
            >
              {mode.secret}
            </code>
          </p>
          <p className="text-sm">2. アプリに表示された6桁のコードを入力してください。</p>
        </Card>
      ) : (
        <p className="text-sm">認証アプリに表示されている6桁のコードを入力してください。</p>
      )}

      <Field id="mfa-code" label="確認コード" required>
        <TextInput
          id="mfa-code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          required
        />
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" loading={pending} disabled={code.length !== 6}>
        確認する
      </Button>
    </form>
  );
}

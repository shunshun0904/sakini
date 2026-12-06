"use client";

import { useState } from "react";
import { LOGIN_LINK_TEXT, LOGIN_TEXT } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { confirmEmailLink, type EmailLink } from "@/lib/email-link";
import { rememberLoginInBrowser } from "@/lib/last-login";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * メールのリンクを確かめるボタン（設計判断 183）。押したときに、このブラウザから Supabase へ確かめる
 * （確かめの回数は、この人の IP に数えられる）
 */
export function ConfirmLink({ link, button }: { link: EmailLink; button: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setPending(true);
    setError(null);
    const result = await confirmEmailLink(link, {
      verify: (params) => getSupabaseBrowserClient().auth.verifyOtp(params),
      syncBillingEmail: () => api.billing.syncEmail(),
      // ログインの画面に「前回はメールアドレスでログインしました。」と出す（設計判断 216）
      rememberLogin: () => rememberLoginInBrowser("email"),
    });
    if (result.status === "redirect") {
      // 読み込み直して移る（ログインした状態で画面を作り直す。リンクの URL は履歴に残さない）
      window.location.replace(result.path);
      return;
    }
    setPending(false);
    setError(
      result.status === "rate_limited" ? LOGIN_TEXT.verifyRateLimited : LOGIN_LINK_TEXT.failed,
    );
  }

  return (
    <div className="space-y-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="button" loading={pending} onClick={() => void confirm()}>
        {button}
      </Button>
    </div>
  );
}

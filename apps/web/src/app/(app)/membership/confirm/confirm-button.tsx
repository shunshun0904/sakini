"use client";

import { useState } from "react";
import type { MembershipPlanMonths } from "@sakini/shared";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/**
 * 最終確認画面の「この内容で申し込む」。選んだプランの Stripe の支払いの画面（Checkout）へ移る
 * （設計判断 110・131）
 */
export function ConfirmCheckoutButton({
  returnTo,
  months,
  label,
}: {
  returnTo: string;
  months: MembershipPlanMonths;
  label: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setPending(true);
    setError(null);
    try {
      const { url } = await api.billing.checkout({ returnTo, months });
      window.location.assign(url);
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "画面を開けませんでした。もう一度お試しください。",
      );
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" loading={pending} onClick={go}>
        {label}
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

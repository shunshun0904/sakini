"use client";

import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/** 有料会員の申し込み（Stripe Checkout）と、お支払い・解約の管理（カスタマーポータル）へ移るボタン */
export function MembershipButton({
  mode,
  label,
  returnTo,
  variant = "primary",
}: {
  mode: "checkout" | "portal";
  label: string;
  returnTo?: string;
  variant?: "primary" | "secondary";
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setPending(true);
    setError(null);
    try {
      const { url } =
        mode === "checkout"
          ? await api.billing.checkout(returnTo ? { returnTo } : {})
          : await api.billing.portal();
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
      <Button type="button" variant={variant} loading={pending} onClick={go}>
        {label}
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { membershipConfirmUrl } from "@/lib/membership-confirm";

/**
 * 有料会員の申し込みと、お支払い・解約の管理（カスタマーポータル）へ移るボタン。
 * 申し込みは、すぐに支払いの画面へ移らず、最終確認画面（特定商取引法 第12条の6。設計判断 110）で内容を見せてから移る
 */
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
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    if (mode === "checkout") {
      router.push(membershipConfirmUrl(returnTo));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const { url } = await api.billing.portal();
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

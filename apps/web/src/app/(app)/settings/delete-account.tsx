"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";

export function DeleteAccount() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    if (!acknowledged) return;
    setPending(true);
    setError(null);
    try {
      await api.deleteAccount({ acknowledged: true });
      router.replace("/");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "退会の手続きができませんでした。");
      setPending(false);
    }
  }

  if (!open) {
    return (
      <Button type="button" variant="ghost" onClick={() => setOpen(true)}>
        退会の手続きへ
      </Button>
    );
  }

  return (
    <Card className="space-y-4 border-danger/40">
      <p className="font-bold">退会すると、次の情報を削除し、ログインできなくなります。</p>
      <ul className="list-disc pl-5 text-sm">
        <li>プロフィールと質問票の回答</li>
        <li>あなたのAI（自己紹介と話し方の設定）</li>
        <li>プロフィール写真</li>
      </ul>
      <p className="text-sm text-muted">
        年齢確認の審査記録（書類の種類・審査日時）は、法令への対応のため残ります。書類の画像は残りません。
      </p>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          className="mt-1 size-5 accent-[var(--color-danger)]"
        />
        <span className="text-sm">退会すると元に戻せないことを理解しました</span>
      </label>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button
        type="button"
        variant="danger"
        disabled={!acknowledged}
        loading={pending}
        onClick={submit}
      >
        退会する
      </Button>
      <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
        やめる
      </Button>
    </Card>
  );
}

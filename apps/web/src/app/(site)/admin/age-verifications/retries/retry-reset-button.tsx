"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/**
 * 年齢確認の出し直しの回数を戻すボタン（設計判断 177）。押したあと、文言で確かめてから戻す。
 * 画面を読み直し終えるまで押せないままにする（二度押ししないように）
 */
export function RetryResetButton({ userId, name }: { userId: string; name: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = saving || refreshing;

  async function reset() {
    setSaving(true);
    setError(null);
    try {
      await api.admin.resetAgeRetry(userId);
      setConfirming(false);
      startTransition(() => router.refresh());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
    } finally {
      setSaving(false);
    }
  }

  if (!confirming) {
    return (
      <Button type="button" variant="secondary" onClick={() => setConfirming(true)}>
        出し直せるように戻す
      </Button>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <p className="text-sm">
        {name}
        さんが、もう一度年齢確認を出せるようにします（これまでの却下は数えなくなります）。本人の書類で出し直せそうなときだけ戻し、本人にはお問い合わせの返信で知らせてください。
      </p>
      <Button type="button" loading={busy} onClick={reset}>
        出し直せるように戻す
      </Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
        やめる
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

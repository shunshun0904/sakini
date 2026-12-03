"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ApiError } from "@sakini/api-client";
import type { ModerationAction } from "@sakini/shared";
import { Button, Spinner } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/**
 * 運営による非表示の小さなボタン（通報の詳細と、年齢確認の審査で使う）。
 * confirm を渡すと、押したあとに文言で確かめてから実行する。
 * 画面を読み直し終えるまで押せないままにする（二度押しで別の操作にならないように）。
 */
export function ModerationButton({
  action,
  targetId,
  reportId,
  reason,
  label,
  confirm,
}: {
  action: ModerationAction;
  targetId: string;
  /** 対応のもとになった通報（通報の詳細から使うとき） */
  reportId?: string;
  /** 運営の記録に残す理由（省くと、通報があれば「通報への対応」、なければ「運営の判断」） */
  reason?: string;
  label: string;
  confirm?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = saving || refreshing;

  async function run() {
    setSaving(true);
    setError(null);
    try {
      await api.admin.moderate({ action, targetId, reportId, reason });
      setConfirming(false);
      startTransition(() => router.refresh());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
    } finally {
      setSaving(false);
    }
  }

  if (confirm && confirming) {
    return (
      <div className="space-y-2 rounded-xl border border-danger/40 p-3">
        <p className="text-sm">{confirm}</p>
        <Button type="button" variant="danger" loading={busy} onClick={run}>
          {label}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
          やめる
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => (confirm ? setConfirming(true) : run())}
        className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-xs font-bold hover:border-brand hover:text-brand-strong disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? <Spinner /> : null}
        {label}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

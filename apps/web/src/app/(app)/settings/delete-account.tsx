"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { PATHS, WITHDRAWAL_REASONS, type WithdrawalReason } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

export function DeleteAccount() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reasons, setReasons] = useState<WithdrawalReason[]>([]);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    if (!acknowledged) return;
    setPending(true);
    setError(null);
    try {
      await api.deleteAccount({
        acknowledged: true,
        ...(reasons.length > 0 ? { reasons } : {}),
        ...(comment.trim() ? { comment } : {}),
      });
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
      <fieldset className="space-y-2">
        <legend className="text-sm font-bold">よければ、退会の理由を教えてください（任意）</legend>
        <p className="text-xs text-muted">
          あなたと結び付けずに残し、Sakini
          をよくするのに使います。お休みしたいだけなら、設定の「お相手探しをお休みする」も使えます。
        </p>
        <div className="grid gap-1.5">
          {WITHDRAWAL_REASONS.map((r) => (
            <label key={r.value} className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={reasons.includes(r.value)}
                onChange={(e) =>
                  setReasons((prev) =>
                    e.target.checked ? [...prev, r.value] : prev.filter((v) => v !== r.value),
                  )
                }
                className="size-5 accent-[var(--color-brand)]"
              />
              {r.label}
            </label>
          ))}
        </div>
        <TextArea
          aria-label="ひとこと（任意）"
          placeholder="ひとこと（任意。500文字まで）"
          value={comment}
          maxLength={500}
          rows={3}
          onChange={(e) => setComment(e.target.value)}
        />
        <p className="text-xs text-muted">
          ご意見への返信が必要なときは、退会の前に
          <Link href={PATHS.contact} className="underline">
            お問い合わせ
          </Link>
          からどうぞ。
        </p>
      </fieldset>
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

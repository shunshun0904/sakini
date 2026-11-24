"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { END_MATCH_TEXT } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/**
 * 本マッチングを終える（やり取りのメニュー。設計判断 81）。確かめてから終える。
 * 終えたら画面を読み直して、終了した本マッチングの表示にする（終えたことの表示は、そのあとも残す）
 */
export function EndMatchAction({
  matchId,
  counterpartName,
  closed,
}: {
  matchId: string;
  counterpartName: string;
  /** すでに終わっている（お相手が終えた・ブロックしたときも）。終えたあとの表示のほかは出さない */
  closed: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      await api.endMatch(matchId);
      setDone(true);
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : END_MATCH_TEXT.failed);
    } finally {
      setPending(false);
    }
  }

  if (done) return <Alert tone="ok">{END_MATCH_TEXT.done}</Alert>;
  if (closed) return null;
  return (
    <section className="space-y-3" aria-label={END_MATCH_TEXT.action}>
      {confirming ? (
        <div className="space-y-3 rounded-2xl border border-line p-4">
          <p className="text-sm">{END_MATCH_TEXT.confirm(counterpartName)}</p>
          <p className="text-xs text-muted">{END_MATCH_TEXT.note}</p>
          <Button type="button" variant="danger" loading={pending} onClick={submit}>
            {END_MATCH_TEXT.submit}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
            やめる
          </Button>
        </div>
      ) : (
        <button
          type="button"
          className="text-sm text-muted underline"
          onClick={() => setConfirming(true)}
        >
          {END_MATCH_TEXT.action}
        </button>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </section>
  );
}

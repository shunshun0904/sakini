"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

type Mode = "idle" | "report" | "block";

/**
 * 通報とブロック（提案の画面とメッセージの画面で共通）。
 * ブロックすると成立中のマッチは終了し、以後この相手とはペアになりません。
 * 終了したマッチでも、受け付けた旨の表示を残すため、画面からは外さずに canBlock で切り替える。
 */
export function SafetyActions({
  counterpartId,
  counterpartName,
  matchId,
  canBlock = true,
}: {
  counterpartId: string;
  counterpartName: string;
  matchId?: string;
  /** false のときは通報だけを出す（終了したマッチなど） */
  canBlock?: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("idle");
  const [reason, setReason] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function submitReport() {
    setPending(true);
    setError(null);
    try {
      await api.report({
        reportedId: counterpartId,
        ...(matchId ? { matchId } : {}),
        reason,
        block: canBlock && alsoBlock,
      });
      setDone(
        canBlock && alsoBlock
          ? "通報を受け付け、ブロックしました。運営が内容を確認します。"
          : "通報を受け付けました。運営が内容を確認します。",
      );
      setMode("idle");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "送信できませんでした。");
    } finally {
      setPending(false);
    }
  }

  async function submitBlock() {
    setPending(true);
    setError(null);
    try {
      await api.block({ blockedId: counterpartId });
      setDone("ブロックしました。今後この方とはペアになりません。");
      setMode("idle");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ブロックできませんでした。");
    } finally {
      setPending(false);
    }
  }

  if (done) return <Alert tone="ok">{done}</Alert>;

  return (
    <section className="space-y-3" aria-label="通報とブロック">
      {mode === "idle" ? (
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <button type="button" className="text-muted underline" onClick={() => setMode("report")}>
            通報する
          </button>
          {canBlock ? (
            <button type="button" className="text-muted underline" onClick={() => setMode("block")}>
              ブロックする
            </button>
          ) : null}
        </div>
      ) : null}

      {mode === "report" ? (
        <div className="space-y-3 rounded-2xl border border-line p-4">
          <Field
            id="report-reason"
            label={`${counterpartName}さんを通報する理由`}
            help="運営だけが確認します。相手に通報したことは伝わりません。"
            required
          >
            <TextArea
              id="report-reason"
              value={reason}
              maxLength={2000}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {canBlock ? (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-[var(--color-brand)]"
                checked={alsoBlock}
                onChange={(e) => setAlsoBlock(e.target.checked)}
              />
              <span>この方をブロックする（メッセージは終了し、今後ペアになりません）</span>
            </label>
          ) : null}
          <Button
            type="button"
            variant="danger"
            loading={pending}
            disabled={!reason.trim()}
            onClick={submitReport}
          >
            通報する
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
            やめる
          </Button>
        </div>
      ) : null}

      {mode === "block" ? (
        <div className="space-y-3 rounded-2xl border border-line p-4">
          <p className="text-sm">
            {counterpartName}
            さんをブロックしますか？メッセージは終了し、今後この方とはペアになりません。相手にブロックしたことは通知されません。
          </p>
          <Button type="button" variant="danger" loading={pending} onClick={submitBlock}>
            ブロックする
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
            やめる
          </Button>
        </div>
      ) : null}

      {error ? <Alert tone="danger">{error}</Alert> : null}
    </section>
  );
}

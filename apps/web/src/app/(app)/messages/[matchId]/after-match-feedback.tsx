"use client";

import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { AFTER_MATCH_QUESTION, AFTER_MATCH_RATING_LABELS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

const RATINGS = [5, 4, 3, 2, 1] as const;

/**
 * 本マッチングのあとの一言（β版の声。設計判断 94）。1つの本マッチングにつき1回だけ聞く。
 * 「答えない」を選んだときも記録し、次からは出さない
 */
export function AfterMatchFeedback({ matchId }: { matchId: string }) {
  const [rating, setRating] = useState<number | null>(null);
  const [body, setBody] = useState("");
  const [done, setDone] = useState<"sent" | "skipped" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function send(value: number | null) {
    setPending(true);
    setError(null);
    try {
      await api.sendFeedback({
        source: "after_match",
        matchId,
        rating: value,
        ...(value !== null && body.trim() ? { body } : {}),
      });
      setDone(value === null ? "skipped" : "sent");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "送信できませんでした。");
    } finally {
      setPending(false);
    }
  }

  if (done === "skipped") return null;
  if (done === "sent") {
    return (
      <Alert tone="ok" title="ありがとうございました">
        いただいた声は、AIマッチングをよくするのに使います。
      </Alert>
    );
  }

  return (
    <section
      aria-labelledby="after-match-question"
      className="space-y-3 rounded-[var(--radius-card)] border border-line bg-surface p-4"
    >
      <div>
        <p className="text-xs font-bold text-brand-strong">ひとことアンケート</p>
        <h2 id="after-match-question" className="mt-0.5 font-bold [word-break:auto-phrase]">
          {AFTER_MATCH_QUESTION}
        </h2>
      </div>
      <div role="radiogroup" aria-labelledby="after-match-question" className="grid gap-1.5">
        {RATINGS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={rating === value}
            onClick={() => setRating(value)}
            className={`rounded-2xl border px-4 py-2 text-left text-sm ${
              rating === value
                ? "border-brand bg-brand-soft font-bold text-brand-strong"
                : "border-line bg-surface"
            }`}
          >
            {AFTER_MATCH_RATING_LABELS[value]}
          </button>
        ))}
      </div>
      {rating !== null ? (
        <TextArea
          aria-label="よければ、ひとこと（任意）"
          placeholder="よければ、ひとこと（任意）"
          value={body}
          maxLength={500}
          rows={2}
          onChange={(e) => setBody(e.target.value)}
        />
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex items-center gap-3">
        <Button
          type="button"
          loading={pending}
          disabled={rating === null}
          onClick={() => void send(rating)}
        >
          送る
        </Button>
        <button
          type="button"
          disabled={pending}
          onClick={() => void send(null)}
          className="shrink-0 px-2 text-sm font-bold text-muted"
        >
          答えない
        </button>
      </div>
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LIKENESS_RATING_LABELS } from "@sakini/shared";
import { ApiError } from "@sakini/api-client";
import { HeartIcon } from "@/components/icons";
import { MatchCelebration } from "@/components/match-celebration";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceFieldset, ChoiceOption } from "@/components/ui/field";
import { api } from "@/lib/api-client";

const RATINGS = [5, 4, 3, 2, 1] as const;
type Decision = "accepted" | "declined";

/**
 * 画面下の「見送る／いいね」と、送る前の本人らしさの評価（あなたのAIの改善に使う指標）。
 * 双方が「いいね」したら本マッチング成立の画面を出す。
 */
export function RespondActions({
  proposalId,
  counterpartName,
  counterpartPhotoUrl,
  myName,
  myPhotoUrl,
  expiresLabel,
}: {
  proposalId: string;
  counterpartName: string;
  counterpartPhotoUrl: string | undefined;
  myName: string;
  myPhotoUrl: string | undefined;
  expiresLabel: string;
}) {
  const router = useRouter();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [matchId, setMatchId] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!decision) return;
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDecision(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [decision]);

  async function submit() {
    if (!decision || rating === null) return;
    setPending(true);
    setError(null);
    try {
      const result = await api.respondToProposal(proposalId, { decision, likenessRating: rating });
      if (result.status === "expired") {
        setError("回答の期限を過ぎていました。");
        router.refresh();
        return;
      }
      setDecision(null);
      if (result.matchId) setMatchId(result.matchId);
      else router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "送れませんでした。もう一度お試しください。");
    } finally {
      setPending(false);
    }
  }

  if (matchId) {
    return (
      <MatchCelebration
        matchId={matchId}
        myName={myName}
        myPhotoUrl={myPhotoUrl}
        counterpartName={counterpartName}
        counterpartPhotoUrl={counterpartPhotoUrl}
        onClose={() => {
          setMatchId(null);
          router.refresh();
        }}
      />
    );
  }

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto max-w-md px-4 pb-2 pt-3">
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setDecision("declined")}
              className="h-14 flex-1 rounded-full border border-line bg-surface font-bold text-ink"
            >
              見送る
            </button>
            <button
              type="button"
              onClick={() => setDecision("accepted")}
              className="flex h-14 flex-[1.6] items-center justify-center gap-2 rounded-full bg-brand font-bold text-white shadow-[0_6px_16px_rgba(14,124,118,0.35)]"
            >
              <HeartIcon filled width={20} height={20} />
              いいね
            </button>
          </div>
          <p className="mt-1.5 text-center text-[11px] text-muted">回答期限：{expiresLabel}</p>
        </div>
      </div>

      {decision ? (
        <div
          className="fixed inset-0 z-30 flex items-end bg-scrim/40"
          onClick={() => setDecision(null)}
        >
          <div
            ref={sheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rating-title"
            onClick={(e) => e.stopPropagation()}
            className="mx-auto w-full max-w-md space-y-4 rounded-t-[28px] bg-surface px-5 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-5 outline-none"
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true" />
            <h2 id="rating-title" className="text-lg font-bold">
              {decision === "accepted" ? "いいねを送る前に" : "見送る前に"}
            </h2>
            <ChoiceFieldset
              legend="この会話のあなたのAIは、どのくらいあなたらしかったですか？"
              help="AIを改善するために使います。お相手には伝わりません。"
              required
            >
              <div className="grid gap-2">
                {RATINGS.map((value) => (
                  <ChoiceOption
                    key={value}
                    type="radio"
                    name="likeness"
                    value={String(value)}
                    label={`${value}：${LIKENESS_RATING_LABELS[value]}`}
                    checked={rating === value}
                    onChange={() => setRating(value)}
                  />
                ))}
              </div>
            </ChoiceFieldset>
            <Button
              type="button"
              loading={pending}
              disabled={rating === null}
              onClick={submit}
              variant={decision === "accepted" ? "primary" : "secondary"}
            >
              {decision === "accepted" ? "いいねを送る" : "見送る"}
            </Button>
            <button
              type="button"
              onClick={() => setDecision(null)}
              className="h-11 w-full text-sm font-bold text-muted"
            >
              やめる
            </button>
            {error ? <Alert tone="danger">{error}</Alert> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { LIKENESS_RATING_LABELS, likesOpen, respondNote, type TalkStatus } from "@sakini/shared";
import { ApiError } from "@sakini/api-client";
import { HeartIcon } from "@/components/icons";
import { MatchCelebration } from "@/components/match-celebration";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceFieldset, ChoiceOption } from "@/components/ui/field";
import { api } from "@/lib/api-client";
import { useReducedMotion } from "@/lib/use-reduced-motion";

const RATINGS = [5, 4, 3, 2, 1] as const;
type Decision = "accepted" | "declined";

/** いいねを押したときに飛び散る粒（8方向） */
const BURST = Array.from({ length: 8 }, (_, i) => {
  const angle = (i / 8) * Math.PI * 2;
  return {
    dx: `${Math.round(Math.cos(angle) * 64)}px`,
    dy: `${Math.round(Math.sin(angle) * 40)}px`,
    heart: i % 2 === 0,
  };
});

/** いいねを押してから、評価を聞く画面を出すまで（ハートが飛び散るのを見せる） */
const BURST_MS = 260;
/** いいねを送ったあと、画面が切り替わるまでハートを見せる時間 */
const LIKED_MS = 1100;
/** setTimeout で待てる最長（これより先の解禁は、開き直したときに反映する） */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * 画面下の「見送る／いいね」と、送る前の本人らしさの評価（あなたのAIの改善に使う指標）。
 * 双方が「いいね」したら本マッチング成立の画面を出す。
 * 数晩の会話（設計判断 197）のいいねは、受け付け始める時刻（likesFrom）から。それまでは押せず、時刻を出す
 * （画面を開いたまま時刻を過ぎたら、押せるようにする）。見送りはいつでもできる
 */
export function RespondActions({
  proposalId,
  counterpartName,
  counterpartPhotoUrl,
  myName,
  myPhotoUrl,
  talk,
  likesFrom,
  expiresAt,
  renderedAt,
}: {
  proposalId: string;
  counterpartName: string;
  counterpartPhotoUrl: string | undefined;
  myName: string;
  myPhotoUrl: string | undefined;
  talk: TalkStatus;
  likesFrom: string | null;
  expiresAt: string;
  /** サーバーで画面を作った時刻（はじめの表示をサーバーとそろえる） */
  renderedAt: string;
}) {
  const router = useRouter();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [matchId, setMatchId] = useState<string | null>(null);
  // いいねを押した回数（押すたびに粒を飛ばし直す）と、送ったあとのハート
  const [bursts, setBursts] = useState(0);
  const [liked, setLiked] = useState(false);
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  // いいねを受け付けているか（はじめはサーバーと同じ時刻で決め、受け付け始める時刻に切り替える）
  const [now, setNow] = useState(() => new Date(renderedAt));
  const canLike = likesOpen(likesFrom, now);
  const note = respondNote({ talk, likesFrom, expiresAt }, now);

  useEffect(() => {
    if (canLike || !likesFrom) return;
    const wait = new Date(likesFrom).getTime() - Date.now();
    if (wait > MAX_TIMEOUT_MS) return;
    const timer = window.setTimeout(() => setNow(new Date()), Math.max(0, wait) + 1000);
    return () => window.clearTimeout(timer);
  }, [canLike, likesFrom]);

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
      if (result.matchId) {
        setMatchId(result.matchId);
      } else if (decision === "accepted" && !reduced) {
        // ハートが弾んでから、返事を待つ画面に切り替える
        setLiked(true);
        window.setTimeout(() => router.refresh(), LIKED_MS);
      } else {
        router.refresh();
      }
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
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line/60 bg-surface/75 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto max-w-md px-4 pb-2 pt-3">
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setDecision("declined")}
              className="glass h-14 flex-1 rounded-full font-bold text-ink transition-transform active:scale-[0.97]"
            >
              見送る
            </button>
            <div className="relative flex-[1.6]">
              <button
                type="button"
                disabled={!canLike}
                aria-describedby="respond-note"
                onClick={() => {
                  setBursts((n) => n + 1);
                  if (reduced) setDecision("accepted");
                  else window.setTimeout(() => setDecision("accepted"), BURST_MS);
                }}
                className="sheen flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] font-bold text-white shadow-[0_10px_30px_-10px_color-mix(in_srgb,var(--color-glow-1)_85%,transparent)] transition-transform active:scale-[0.97] disabled:opacity-45 disabled:shadow-none disabled:active:scale-100"
              >
                <HeartIcon
                  filled
                  width={20}
                  height={20}
                  className={canLike ? "animate-heartbeat" : undefined}
                />
                いいね
              </button>
              {/* 押すたびに、ハートと光の粒がボタンのまわりへ飛び散る（ボタンの外まで飛ぶので、ボタンの外に置く） */}
              {bursts > 0 ? (
                <span
                  key={bursts}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                >
                  {BURST.map((b, i) => (
                    <span
                      key={i}
                      className={`burst-dot ${b.heart ? "text-heart" : "size-1.5 rounded-full bg-glow-1"}`}
                      style={{ "--dx": b.dx, "--dy": b.dy } as CSSProperties}
                    >
                      {b.heart ? <HeartIcon filled width={14} height={14} /> : null}
                    </span>
                  ))}
                </span>
              ) : null}
            </div>
          </div>
          <p id="respond-note" className="mt-1.5 text-center text-[11px] text-muted">
            {note}
          </p>
        </div>
      </div>

      {liked ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-40 grid animate-fade place-items-center bg-scrim/20"
        >
          <span className="relative flex size-24 animate-pop items-center justify-center rounded-full bg-heart text-white shadow-[0_16px_50px_-10px_var(--color-heart)]">
            <span className="ring-wave text-heart" />
            <span className="ring-wave text-heart" style={{ animationDelay: "0.5s" }} />
            <HeartIcon filled width={44} height={44} className="animate-heartbeat" />
          </span>
        </div>
      ) : null}

      {decision ? (
        <div
          className="fixed inset-0 z-30 flex animate-fade items-end bg-scrim/40"
          onClick={() => setDecision(null)}
        >
          <div
            ref={sheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rating-title"
            onClick={(e) => e.stopPropagation()}
            className="mx-auto w-full max-w-md animate-sheet-up space-y-4 rounded-t-[28px] border-t border-line/60 bg-surface px-5 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-5 shadow-[0_-18px_50px_-24px_color-mix(in_srgb,var(--color-glow-1)_60%,transparent)] outline-none"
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

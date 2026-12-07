"use client";

import { useEffect, useState } from "react";
import { HeartIcon, SparkleIcon } from "@/components/icons";
import { useReducedMotion } from "@/lib/use-reduced-motion";

type Side = "theirs" | "mine";

/** 見本の会話（実在の利用者の会話ではない）。AIどうしは数日かけて話す（設計判断 197） */
const LINES: { side: Side; text: string; day: number }[] = [
  { side: "theirs", text: "休日はカフェ巡りが好きなんです☕", day: 1 },
  { side: "mine", text: "わかります！おすすめのお店、教えてほしいです", day: 1 },
  { side: "theirs", text: "昨日の話の続きです。駅の近くに、本が読める静かなお店があって", day: 2 },
  { side: "mine", text: "いいですね。ゆっくり話せそうです", day: 2 },
];

type Frame = {
  /** 見せている発言の数 */
  shown: number;
  /** 入力中の印を出す側 */
  typing?: Side;
  /** 会話が数日続くことを見せる */
  continuing?: boolean;
  /** 会話を読んで「いいね」する */
  liked?: boolean;
  /** 次の繰り返しの前に、全体を薄くして消す */
  leaving?: boolean;
  ms: number;
};

/** 終わり（動きを減らす設定のときは、全部の発言とこれを止めたまま見せる） */
const LIKED: Frame = { shown: 4, liked: true, ms: 2800 };

/** 入力中 → 発言 → ……（1日目・2日目）→ 会話は続く → 読んで「いいね」、を繰り返す */
const FRAMES: Frame[] = [
  { shown: 0, typing: "theirs", ms: 800 },
  { shown: 1, ms: 900 },
  { shown: 1, typing: "mine", ms: 900 },
  { shown: 2, ms: 1100 },
  { shown: 2, typing: "theirs", ms: 900 },
  { shown: 3, ms: 1000 },
  { shown: 3, typing: "mine", ms: 800 },
  { shown: 4, ms: 900 },
  { shown: 4, continuing: true, ms: 1500 },
  LIKED,
  { ...LIKED, leaving: true, ms: 600 },
];
/** サーバーで描く形（最初の発言だけ）。JavaScript が動く前も空にしない */
const FIRST = 1;

const BUBBLE: Record<Side, string> = {
  theirs: "rounded-bl-md border border-line bg-surface text-ink",
  mine: "rounded-br-md bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] text-white",
};

/**
 * トップの「AIどうしの会話」の見本。AIマッチングしたお相手と、あなたのAIが数日かけて話し、その会話を読んで
 * 「いいね」するまでを繰り返す（設計判断 116・197）。
 * 飾りなので読み上げない（同じ内容は、下の「マッチングまでの流れ」に文で書いてある）
 */
export function AiChatDemo() {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(FIRST);

  useEffect(() => {
    if (reduced) return;
    const timer = window.setTimeout(
      () => setIndex((i) => (i + 1) % FRAMES.length),
      FRAMES[index]?.ms ?? LIKED.ms,
    );
    return () => window.clearTimeout(timer);
  }, [index, reduced]);

  const frame = reduced ? LIKED : (FRAMES[index] ?? LIKED);
  // 光の粒は、いま話している側から相手の側へ流れる
  const speaker = frame.typing ?? LINES[frame.shown - 1]?.side ?? "theirs";

  return (
    <div
      aria-hidden="true"
      className="glass ai-ring relative mx-auto mt-8 w-full max-w-sm rounded-[28px] p-4 text-left"
    >
      <div className="flex items-center gap-2 px-1 pb-3">
        <Orb label="お相手のAI" side="theirs" active={speaker === "theirs"} />
        <span className="relative h-0.5 flex-1 overflow-hidden rounded-full bg-line">
          <span
            className="absolute inset-y-0 left-0 w-1/3 animate-signal rounded-full bg-[linear-gradient(90deg,transparent,var(--color-glow-1),var(--color-glow-2),transparent)]"
            style={{ animationDirection: speaker === "theirs" ? "normal" : "reverse" }}
          />
        </span>
        <Orb label="あなたのAI" side="mine" active={speaker === "mine"} />
      </div>
      <p className="flex items-center justify-center gap-1 pb-2 text-[11px] font-bold text-brand-strong">
        <SparkleIcon width={12} height={12} />
        AIマッチング
      </p>

      <ol
        className={`min-h-[19rem] space-y-2 transition-opacity duration-500 ${
          frame.leaving ? "opacity-0" : "opacity-100"
        }`}
      >
        {LINES.slice(0, frame.shown).map((line, i) => [
          // その日の最初の発言の前に、何日目かの区切りを出す
          line.day !== LINES[i - 1]?.day ? (
            <li
              key={`day-${line.day}`}
              className="flex animate-fade items-center gap-2 text-[11px] font-bold text-muted"
            >
              <span className="h-px flex-1 bg-line" />
              {line.day}日目
              <span className="h-px flex-1 bg-line" />
            </li>
          ) : null,
          <li
            key={line.text}
            className={`flex ${line.side === "mine" ? "justify-end" : "justify-start"}`}
          >
            <p
              className={`w-fit max-w-[85%] animate-pop rounded-[20px] px-4 py-2 text-sm leading-relaxed ${BUBBLE[line.side]} ${
                line.side === "mine" ? "origin-bottom-right" : "origin-bottom-left"
              }`}
            >
              {line.text}
            </p>
          </li>,
        ])}
        {frame.typing ? (
          <li
            key="typing"
            className={`flex ${frame.typing === "mine" ? "justify-end" : "justify-start"}`}
          >
            <span
              className={`flex h-9 animate-fade items-center gap-1 rounded-[20px] px-4 ${
                frame.typing === "mine"
                  ? "rounded-br-md bg-brand-soft"
                  : "rounded-bl-md border border-line bg-surface"
              }`}
            >
              {[0, 160, 320].map((delay) => (
                <span
                  key={delay}
                  className="size-1.5 animate-typing rounded-full bg-brand-strong"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </span>
          </li>
        ) : null}
      </ol>

      <div
        className={`flex h-14 flex-col items-center justify-center transition-opacity duration-500 ${
          frame.leaving ? "opacity-0" : "opacity-100"
        }`}
      >
        {frame.continuing ? (
          <p className="text-aurora animate-fade text-xs font-bold tracking-wider">
            AIどうしの会話は、数日かけて続きます…
          </p>
        ) : null}
        {frame.liked ? (
          <>
            <p className="inline-flex animate-pop items-center gap-1.5 rounded-full bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] px-4 py-1 text-sm font-bold text-white shadow-[0_8px_28px_-8px_color-mix(in_srgb,var(--color-glow-1)_90%,transparent)]">
              <HeartIcon filled width={16} height={16} />
              いいね
            </p>
            <p className="mt-1 animate-fade text-[11px] text-muted">
              会話を読んで、決めるのはあなた
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** 会話している AI の印。話している側は、光の輪が広がる */
function Orb({ label, side, active }: { label: string; side: Side; active: boolean }) {
  const fill =
    side === "mine"
      ? "bg-[linear-gradient(135deg,var(--color-brand),var(--color-brand-2))]"
      : "bg-[linear-gradient(135deg,var(--color-glow-3),var(--color-glow-2))]";
  return (
    <span className="flex w-16 flex-col items-center gap-1">
      <span className="relative flex size-10 items-center justify-center">
        {active ? (
          <span className={`absolute inset-0 animate-ping rounded-full opacity-40 ${fill}`} />
        ) : null}
        <span
          className={`relative flex size-10 items-center justify-center rounded-full text-white ${fill} ${
            active ? "scale-105" : "scale-95 opacity-80"
          } transition-[transform,opacity] duration-300`}
        >
          <SparkleIcon width={18} height={18} />
        </span>
      </span>
      <span className="text-[11px] font-bold text-muted">{label}</span>
    </span>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, type CSSProperties } from "react";
import { PATHS } from "@sakini/shared";
import { Avatar } from "@/components/avatar";
import { HeartIcon } from "@/components/icons";

/** 紙吹雪の色（光の色・いいねの色・白） */
const CONFETTI_COLORS = [
  "var(--color-glow-1)",
  "var(--color-glow-2)",
  "var(--color-glow-3)",
  "var(--color-heart)",
  "#ffffff",
];

/** 紙吹雪（毎回同じ並びにして、サーバーとブラウザの描画をそろえる） */
const CONFETTI = Array.from({ length: 30 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  delay: ((i * 53) % 100) / 38,
  duration: 2.8 + ((i * 29) % 100) / 45,
  width: 6 + (i % 3) * 2,
  height: 10 + (i % 4) * 2,
  rotate: (i * 47) % 360,
  drift: ((i * 61) % 80) - 40,
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
}));

/**
 * 本マッチング成立のお祝いの画面（いいねした直後に出す。設計判断 116）。
 * 2人の写真が左右から寄ってきて、真ん中でハートが弾み、紙吹雪が舞う。
 * 端末で「動きを減らす」にしていれば、動かさずに最後の形だけを見せる（紙吹雪は出さない）
 */
export function MatchCelebration({
  matchId,
  myName,
  myPhotoUrl,
  counterpartName,
  counterpartPhotoUrl,
  onClose,
}: {
  matchId: string;
  myName: string;
  myPhotoUrl: string | undefined;
  counterpartName: string;
  counterpartPhotoUrl: string | undefined;
  onClose: () => void;
}) {
  const ctaRef = useRef<HTMLAnchorElement>(null);
  const close = useEffectEvent(() => onClose());

  // 開いたら「メッセージを送る」へ移り、Esc で閉じられるようにする
  useEffect(() => {
    ctaRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="matched-title"
      className="fixed inset-0 z-40 isolate flex animate-fade flex-col items-center justify-center overflow-hidden px-6 text-center text-white"
    >
      {/* 背景：ティールから紫へのグラデーションに、光がにじむ */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-20 bg-[linear-gradient(160deg,var(--color-brand),var(--color-brand-2)_55%,color-mix(in_srgb,var(--color-glow-3)_65%,var(--color-scrim)))]"
      />
      <div
        aria-hidden="true"
        className="hero-glow absolute inset-x-0 top-1/4 -z-10 h-96 animate-float opacity-80"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 motion-reduce:hidden"
      >
        {CONFETTI.map((c, i) => (
          <span
            key={i}
            className="confetti"
            style={
              {
                left: `${c.left}%`,
                width: c.width,
                height: c.height,
                background: c.color,
                animationDelay: `${c.delay}s`,
                animationDuration: `${c.duration}s`,
                "--r": `${c.rotate}deg`,
                "--drift": `${c.drift}px`,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <div className="flex items-center">
        <div className="animate-from-left">
          <Avatar
            name={myName}
            url={myPhotoUrl}
            size={104}
            className="shadow-[0_12px_40px_-12px_rgba(0,0,0,0.5)] ring-4 ring-white"
          />
        </div>
        <span
          className="relative z-10 -mx-3 flex size-14 animate-pop items-center justify-center rounded-full bg-white text-heart shadow-lg"
          style={{ animationDelay: "520ms" }}
        >
          <span aria-hidden="true" className="ring-wave text-white" />
          <span
            aria-hidden="true"
            className="ring-wave text-white"
            style={{ animationDelay: "0.9s" }}
          />
          <HeartIcon filled width={28} height={28} className="animate-heartbeat" />
        </span>
        <div className="animate-from-right">
          <Avatar
            name={counterpartName}
            url={counterpartPhotoUrl}
            size={104}
            className="shadow-[0_12px_40px_-12px_rgba(0,0,0,0.5)] ring-4 ring-white"
          />
        </div>
      </div>
      <h2
        id="matched-title"
        className="mt-8 animate-rise text-3xl font-extrabold [text-shadow:0_4px_24px_rgba(0,0,0,0.25)]"
        style={{ animationDelay: "700ms" }}
      >
        本マッチングしました！
      </h2>
      <p
        className="mt-3 animate-rise leading-relaxed text-white/90"
        style={{ animationDelay: "820ms" }}
      >
        {counterpartName}さんも、あなたに「いいね」しました。
        <br />
        さっそくメッセージを送ってみましょう。
      </p>
      <div
        className="mt-10 w-full max-w-sm animate-rise space-y-3"
        style={{ animationDelay: "940ms" }}
      >
        <Link
          ref={ctaRef}
          href={`${PATHS.messages}/${matchId}`}
          className="sheen flex h-14 w-full items-center justify-center rounded-full bg-white font-bold text-brand shadow-[0_10px_40px_-8px_rgba(255,255,255,0.65)] transition-transform active:scale-[0.98]"
        >
          メッセージを送る
        </Link>
        <button type="button" onClick={onClose} className="h-12 w-full font-bold text-white/90">
          あとで
        </button>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useEffectEvent, useId, useRef, useSyncExternalStore } from "react";
import {
  PHASE_NOTICE_STORAGE_KEY,
  phaseBadge,
  shouldShowPhaseNotice,
  type PhaseBadge,
  type ServicePhase,
} from "@sakini/shared";
import { buttonClass } from "@/components/ui/button";

/** 端末の保存先（localStorage）が使えないブラウザでも、開いている間は覚えておく */
let seenInMemory: string | null = null;
const listeners = new Set<() => void>();

function storedSeen(): string | null {
  try {
    return window.localStorage.getItem(PHASE_NOTICE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberSeen(phase: ServicePhase): void {
  seenInMemory = phase;
  try {
    window.localStorage.setItem(PHASE_NOTICE_STORAGE_KEY, phase);
  } catch {
    // 保存できないブラウザでは、開いている間だけ覚える
  }
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // ほかのタブで閉じたときも、こちらを閉じる
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * 事前登録・β版であることを、最初に1回だけ知らせる（設計判断 140）。端末ごとに覚え、段階が変わったらもう一度1回出す。
 * 見たかは端末にしか分からないので、サーバーでは出さず、画面が開いてから出す（見た人には一度も出ない）
 */
export function PhaseNotice({ phase }: { phase: ServicePhase }) {
  const badge = phaseBadge(phase);
  const open = useSyncExternalStore(
    subscribe,
    () => seenInMemory !== phase && shouldShowPhaseNotice(phase, storedSeen()),
    () => false,
  );
  if (!open || !badge) return null;
  return <NoticeDialog badge={badge} onClose={() => rememberSeen(phase)} />;
}

function NoticeDialog({ badge, onClose }: { badge: PhaseBadge; onClose: () => void }) {
  const titleId = useId();
  const bodyId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useEffectEvent(() => onClose());

  // 開いたら「わかりました」へ移る。Esc で閉じ、Tab では外へ出ない（押せるのはこのボタンだけ）
  useEffect(() => {
    buttonRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        e.preventDefault();
        buttonRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-scrim/50 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm animate-pop space-y-4 rounded-[28px] bg-surface p-6 shadow-[0_24px_60px_-20px_color-mix(in_srgb,var(--color-glow-1)_55%,transparent)]"
      >
        <span className="inline-block rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">
          {badge.ribbon}
        </span>
        <h2 id={titleId} className="text-lg font-bold">
          {badge.title}
        </h2>
        <div id={bodyId} className="space-y-2 text-sm text-muted [word-break:auto-phrase]">
          {badge.body.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <button ref={buttonRef} type="button" onClick={onClose} className={buttonClass()}>
          わかりました
        </button>
      </div>
    </div>
  );
}

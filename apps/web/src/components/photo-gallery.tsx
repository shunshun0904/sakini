"use client";

import { useEffect, useRef, useState, ViewTransition } from "react";
import { COUNTERPART_PROFILE_TEXT as TEXT } from "@sakini/shared";
import { ChevronLeftIcon, CloseIcon } from "@/components/icons";

const ROUND =
  "flex size-11 items-center justify-center rounded-full bg-black/55 text-white aria-disabled:opacity-30";

/**
 * お相手の写真（横に送って見る）。押すと、切り抜かずに画面いっぱいで見られる（設計判断 243）。
 * 大きく見るときも同じ画像を使うので、読み込みは増えない
 */
export function PhotoGallery({
  name,
  urls,
  transitionName,
}: {
  name: string;
  urls: readonly string[];
  /** 1枚目は、カードの写真がそのまま広がってくる（components/proposal-card.tsx） */
  transitionName: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul
        className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4"
        aria-label={`${name}さんの写真`}
      >
        {urls.map((url, i) => {
          const photo = (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={TEXT.photo(name, i + 1)}
              // 2枚目からは、横に送って近づいてから読む
              loading={i === 0 ? "eager" : "lazy"}
              fetchPriority={i === 0 ? "high" : "auto"}
              decoding="async"
              className="aspect-[4/5] w-full rounded-[var(--radius-card)] bg-line object-cover"
            />
          );
          return (
            <li key={url} className="w-[88%] shrink-0 snap-center">
              <button
                type="button"
                aria-label={TEXT.openPhoto(name, i + 1)}
                aria-haspopup="dialog"
                onClick={() => setOpen(i)}
                className="block w-full cursor-zoom-in rounded-[var(--radius-card)]"
              >
                {i === 0 ? (
                  <ViewTransition name={transitionName} share="morph" default="none">
                    {photo}
                  </ViewTransition>
                ) : (
                  photo
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {open !== null ? (
        <PhotoViewer name={name} urls={urls} start={open} onClose={() => setOpen(null)} />
      ) : null}
    </>
  );
}

/** 画面いっぱいの写真。指で横に送るか、前後のボタンと矢印のキーで替える。Esc と「閉じる」で戻る */
function PhotoViewer({
  name,
  urls,
  start,
  onClose,
}: {
  name: string;
  urls: readonly string[];
  start: number;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const trackRef = useRef<HTMLUListElement>(null);
  const [current, setCurrent] = useState(start);

  useEffect(() => {
    const dialog = dialogRef.current;
    const track = trackRef.current;
    // showModal は、後ろの画面の操作を止め、閉じたら押した写真に戻す
    dialog?.showModal();
    if (track) track.scrollLeft = track.clientWidth * start;
    return () => dialog?.close();
  }, [start]);

  function go(index: number) {
    const track = trackRef.current;
    if (!track || index < 0 || index >= urls.length) return;
    track.scrollTo({ left: track.clientWidth * index, behavior: "smooth" });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label={`${name}さんの写真`}
      onClose={onClose}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (step === 0) return;
        e.preventDefault();
        go(current + step);
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black p-0 text-white"
    >
      <ul
        ref={trackRef}
        onScroll={(e) => {
          const { scrollLeft, clientWidth } = e.currentTarget;
          if (clientWidth > 0) setCurrent(Math.round(scrollLeft / clientWidth));
        }}
        className="flex h-full snap-x snap-mandatory overflow-x-auto overscroll-contain [scrollbar-width:none]"
      >
        {urls.map((url, i) => (
          <li key={url} className="h-full w-full shrink-0 snap-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={TEXT.photo(name, i + 1)}
              loading={i === start ? "eager" : "lazy"}
              decoding="async"
              className="h-full w-full object-contain"
            />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => dialogRef.current?.close()}
        aria-label={TEXT.close}
        className={`absolute right-3 top-[calc(env(safe-area-inset-top)+12px)] ${ROUND}`}
      >
        <CloseIcon width={22} height={22} />
      </button>
      {urls.length > 1 ? (
        <div className="absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+16px)] flex items-center justify-center gap-4">
          <button
            type="button"
            aria-label={TEXT.previous}
            // disabled にすると操作の位置が外れ、矢印のキーが効かなくなる
            aria-disabled={current === 0}
            onClick={() => go(current - 1)}
            className={ROUND}
          >
            <ChevronLeftIcon width={22} height={22} />
          </button>
          <p aria-live="polite" className="rounded-full bg-black/55 px-3 py-1 text-sm font-bold">
            {current + 1} / {urls.length}
          </p>
          <button
            type="button"
            aria-label={TEXT.next}
            aria-disabled={current === urls.length - 1}
            onClick={() => go(current + 1)}
            className={ROUND}
          >
            <ChevronLeftIcon width={22} height={22} className="rotate-180" />
          </button>
        </div>
      ) : null}
    </dialog>
  );
}

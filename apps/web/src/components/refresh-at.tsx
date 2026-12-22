"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 次の発言は1日のうちに届く。それより先の時刻は待たない */
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * 決まった時刻が来たら、画面を読み直す（AI どうしの会話を開いたまま待つと、次の発言が届く。設計判断 242）。
 * 裏にある間は読み直さず、戻ってきたときに読み直す。何も描かない
 */
export function RefreshAt({ at }: { at: string }) {
  const router = useRouter();
  useEffect(() => {
    // サーバーの時計とのずれを見込んで、少しあとに読む
    const due = new Date(at).getTime() + 2000;
    const wait = due - Date.now();
    if (!Number.isFinite(wait) || wait > MAX_WAIT_MS) return;
    let done = false;
    const refresh = () => {
      if (done || document.visibilityState !== "visible" || Date.now() < due) return;
      done = true;
      router.refresh();
    };
    const timer = setTimeout(refresh, Math.max(wait, 0));
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [at, router]);
  return null;
}

"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/**
 * 端末で「視差効果を減らす」（動きを減らす）がオンか（設計判断 116）。
 * CSS の動きは globals.css で止まる。JavaScript で動かすもの（会話のデモの繰り返しなど）は、これを見て止める。
 * サーバーで描くときは分からないので false（動きあり）とし、画面が開いてから端末の設定に合わせる
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}

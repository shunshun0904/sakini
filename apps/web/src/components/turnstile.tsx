"use client";

import { TURNSTILE_SCRIPT_URL } from "@sakini/shared";
import { useEffect, useRef } from "react";

/**
 * CAPTCHA の部品（Cloudflare Turnstile。設計判断 109）。確認が済むとトークンを渡す。
 * トークンは一度だけ使え、5分で切れる。使ったあとは resetKey を変えて、部品を置き直す（新しいトークンを得る）。
 * 使い方は Cloudflare の「Embed the widget」（自分で描く形。turnstile.render）にそろえる
 */
type TurnstileApi = {
  render(container: HTMLElement, params: Record<string, unknown>): string | null | undefined;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Turnstile のスクリプトを1回だけ読み込む。CSP の nonce を付け、Turnstile が読み込むものにも引き継がせる */
function loadTurnstile(nonce: string | undefined): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    if (nonce) script.nonce = nonce;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error("Turnstile を読み込めませんでした"));
    };
    script.onerror = () => {
      // 通信の失敗のあと、もう一度読み込めるようにする
      loading = null;
      script.remove();
      reject(new Error("Turnstile を読み込めませんでした"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function Turnstile({
  siteKey,
  nonce,
  resetKey = 0,
  appearance = "interaction-only",
  onToken,
  onError,
}: {
  siteKey: string;
  /** CSP の nonce（リクエストの見出し x-nonce） */
  nonce?: string;
  /** 変えると部品を置き直す（使ったトークンの代わりを得る） */
  resetKey?: number;
  /** interaction-only：ふつうは何も出さず、確かめが要るときだけチェックボックスを出す */
  appearance?: "always" | "interaction-only";
  /** トークンを得たとき。切れた・失敗したときは null */
  onToken: (token: string | null) => void;
  /** 読み込めない・確認に失敗したとき */
  onError?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onToken, onError });
  useEffect(() => {
    handlers.current = { onToken, onError };
  });

  useEffect(() => {
    let widgetId: string | null | undefined;
    let cancelled = false;
    loadTurnstile(nonce)
      .then((api) => {
        if (cancelled || !container.current) return;
        widgetId = api.render(container.current, {
          sitekey: siteKey,
          language: "ja",
          appearance,
          callback: (token: string) => handlers.current.onToken(token),
          "expired-callback": () => handlers.current.onToken(null),
          "timeout-callback": () => handlers.current.onToken(null),
          "error-callback": () => {
            handlers.current.onToken(null);
            handlers.current.onError?.();
          },
        });
      })
      .catch(() => {
        if (!cancelled) handlers.current.onError?.();
      });
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, nonce, appearance, resetKey]);

  return <div ref={container} />;
}

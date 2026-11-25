"use client";

import type { CaptchaMessage } from "@sakini/shared";
import { useEffect, useState } from "react";
import { Turnstile } from "@/components/turnstile";

declare global {
  interface Window {
    /** react-native-webview が入れる、アプリへ知らせを送る口 */
    ReactNativeWebView?: { postMessage(message: string): void };
  }
}

function post(message: CaptchaMessage) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(message));
}

/** 確認が済んだらトークンを、切れたら・失敗したらそのことを、アプリへ知らせる（設計判断 109） */
export function CaptchaBridge({ siteKey, nonce }: { siteKey: string; nonce?: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Web で確認を使っていないときは、アプリはトークンなしで送る
    if (!siteKey) post({ type: "captcha-disabled" });
  }, [siteKey]);

  if (!siteKey) return null;
  return (
    <div className="space-y-2">
      <Turnstile
        siteKey={siteKey}
        nonce={nonce}
        onToken={(token) => {
          if (token) setFailed(false);
          post(token ? { type: "captcha-token", token } : { type: "captcha-expired" });
        }}
        onError={() => {
          setFailed(true);
          post({ type: "captcha-error" });
        }}
      />
      {failed ? (
        <p className="text-center text-xs text-muted">
          確認を読み込めませんでした。通信を確かめてください。
        </p>
      ) : null}
    </div>
  );
}

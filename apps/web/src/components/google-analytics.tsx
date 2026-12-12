"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  analyticsPageLocation,
  analyticsReferrer,
  gtagScriptUrl,
  isAnalyticsExcluded,
} from "@/lib/analytics";

/**
 * Google アナリティクス（GA4。設計判断 121）。測定 ID があるときだけ、ルートの layout が置く
 * （スマートフォンのアプリの中で開く Web の画面（?view=app）には置かない。アプリ本体の画面は Web ではないので測らない）。
 * 管理画面と運営者の二要素認証では、読み込みも送信もしない。
 * gtag.js は、測る画面では最初の HTML の <head> に置く（app/layout.tsx）。読み込まない画面で開き、画面の中で
 * 測る画面へ移ったときだけ、ここで読み込む。
 * 自動の page_view は止め、画面が変わるたびに、番号・招待コード・問い合わせを消した URL で page_view を送る
 * （広告などのリンクに付いた utm の来た元・媒体・キャンペーンだけは残す。設計判断 129）。
 * GA の画面の拡張計測機能で、「ブラウザの履歴イベントに基づくページの変更」と「フォームの操作」はオフにする
 * （オンだと、消す前の URL や、フォームの送り先として番号の入ったページの URL が送られる。docs/deployment.md の 3.10）。
 * ほかに送るのは、登録の質問票で何問目を開いたか（questionnaire_question。onboarding/profile/question-flow.tsx。
 * 答えの中身は送らない。設計判断 136）だけ
 */
type Gtag = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

/**
 * gtag.js と同じ形の gtag を用意し、gtag.js を1回だけ読み込む（読み込む前の呼び出しは dataLayer にたまる。
 * 先に読み込まれていれば、gtag.js が dataLayer に積まれたものをそのつど受け取る）。最初の HTML に置いた gtag.js
 * （app/layout.tsx）があれば、読み込み直さない。CSP の nonce を付ける（'strict-dynamic' で、gtag.js が読み込むものも
 * 動く。設計判断 67）
 */
function prepareGtag(measurementId: string, nonce: string | undefined): Gtag {
  if (window.gtag) return window.gtag;
  const dataLayer = (window.dataLayer ??= []);
  // gtag.js は、配列ではなく arguments が dataLayer に積まれる形を前提にしている
  const gtag: Gtag = function () {
    // eslint-disable-next-line prefer-rest-params
    dataLayer.push(arguments);
  };
  window.gtag = gtag;
  const src = gtagScriptUrl(measurementId);
  if (Array.from(document.scripts).some((script) => script.src === src)) return gtag;
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  if (nonce) script.nonce = nonce;
  document.head.appendChild(script);
  return gtag;
}

export function GoogleAnalytics({
  measurementId,
  nonce,
}: {
  measurementId: string;
  /** CSP の nonce（リクエストの見出し x-nonce） */
  nonce?: string;
}) {
  const pathname = usePathname();
  const configured = useRef(false);
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (isAnalyticsExcluded(pathname)) return;
    const origin = window.location.origin;
    const location = analyticsPageLocation(origin, pathname, window.location.search);
    const gtag = prepareGtag(measurementId, nonce);
    if (!configured.current) {
      configured.current = true;
      gtag("js", new Date());
      gtag("config", measurementId, { send_page_view: false, page_location: location });
    }
    gtag("event", "page_view", {
      page_location: location,
      page_referrer: previous.current ?? analyticsReferrer(document.referrer, origin),
    });
    previous.current = location;
  }, [measurementId, nonce, pathname]);

  return null;
}

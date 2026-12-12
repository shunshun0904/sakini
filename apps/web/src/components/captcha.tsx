"use client";

import { useEffect, useState, type ReactElement } from "react";
import { Turnstile } from "@/components/turnstile";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CaptchaWaiter, type CaptchaWaitStatus } from "@/lib/captcha-waiter";

/** 押したあと、トークンを待っている間に出す文（アプリと同じ） */
export const CAPTCHA_CHECKING_TEXT = "ロボットによる操作でないことを確かめています…";

/** 確かめられなかった（読み込めない・失敗した・時間切れ）ときの文（アプリと同じ） */
export const CAPTCHA_FAILED_TEXT =
  "ロボットによる操作でないことを確かめられませんでした。通信を確かめてから、もう一度お試しください。";

/**
 * ロボットによる操作でないことの確認（Cloudflare Turnstile。設計判断 109）。送るボタンは確認を待たずに押せるようにし、
 * 送る直前に request() を呼ぶと、トークン（確認を使わないときは undefined）が返る。まだなら届くまで待ち、その間は
 * view に「確かめています…」と出す。確かめられなければ CaptchaError で終わり、view に知らせと「もう一度確かめる」を出す
 * （アプリの useCaptcha と同じ動き。設計判断 225）。トークンは一度だけ使えるので、送ったあとに reload を呼ぶ
 */
export function useCaptcha(
  siteKey: string,
  nonce?: string,
): {
  request: () => Promise<string | undefined>;
  reload: () => void;
  view: ReactElement | null;
} {
  const enabled = siteKey !== "";
  const [status, setStatus] = useState<CaptchaWaitStatus>("idle");
  const [widgetKey, setWidgetKey] = useState(0);
  const [waiter] = useState(
    () =>
      new CaptchaWaiter({
        onStatus: setStatus,
        onReload: () => setWidgetKey((key) => key + 1),
      }),
  );
  // 画面を離れたら、時間切れの数えを止める
  useEffect(() => () => waiter.dispose(), [waiter]);

  const request = (): Promise<string | undefined> =>
    enabled ? waiter.request() : Promise.resolve(undefined);
  const reload = () => {
    if (enabled) waiter.reload();
  };

  const view = enabled ? (
    <div className="space-y-2">
      <Turnstile
        siteKey={siteKey}
        nonce={nonce}
        resetKey={widgetKey}
        onToken={(token) => waiter.receive(token)}
        onError={() => waiter.error()}
      />
      {status === "waiting" ? (
        <p role="status" className="text-center text-sm text-muted">
          {CAPTCHA_CHECKING_TEXT}
        </p>
      ) : null}
      {status === "failed" ? (
        <div className="space-y-2">
          <Alert tone="danger">{CAPTCHA_FAILED_TEXT}</Alert>
          <Button type="button" variant="secondary" onClick={() => waiter.reload()}>
            もう一度確かめる
          </Button>
        </div>
      ) : null}
    </div>
  ) : null;

  return { request, reload, view };
}

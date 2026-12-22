"use client";

import { useEffect, useState } from "react";
import { WEB_PUSH_DISMISSED_KEY, WEB_PUSH_TEXT } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  disableWebPush,
  enableWebPush,
  prepareWebPush,
  type WebPushState,
} from "@/lib/web-push-client";

function dismissed(): boolean {
  try {
    return window.localStorage.getItem(WEB_PUSH_DISMISSED_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * iPhone への通知（設計判断 252）。iPhone・iPad だけに出す。
 * home：これから受け取れる人だけに出し、「あとで」で閉じたら出さない（設定にはいつもある）
 */
export function WebPushCard({
  publicKey,
  place,
}: {
  publicKey: string;
  place: "home" | "settings";
}) {
  const [state, setState] = useState<WebPushState>("hidden");
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    prepareWebPush(publicKey)
      .then((result) => {
        if (!active) return;
        setRegistration(result.registration);
        setClosed(place === "home" && dismissed());
        setState(result.state);
      })
      .catch(() => {
        // 調べられないときは出さない（設定の画面を開き直せば、もう一度調べる）
      });
    return () => {
      active = false;
    };
  }, [publicKey, place]);

  async function run(change: () => Promise<WebPushState>) {
    setBusy(true);
    setFailed(false);
    try {
      setState(await change());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setClosed(true);
    try {
      window.localStorage.setItem(WEB_PUSH_DISMISSED_KEY, "1");
    } catch {
      // 保存できないブラウザでは、開いている間だけ閉じる
    }
  }

  const home = place === "home";
  if (state === "hidden" || closed || (home && state !== "install" && state !== "off")) return null;

  return (
    <Card className="space-y-3">
      <h3 className="font-bold">{WEB_PUSH_TEXT.title}</h3>
      <p className="text-sm text-muted [word-break:auto-phrase]">{WEB_PUSH_TEXT.description}</p>

      {state === "install" ? (
        <>
          <p className="text-sm [word-break:auto-phrase]">{WEB_PUSH_TEXT.installLead}</p>
          {/* ホームではお相手の一覧を押し下げないよう、手順をたたんでおく */}
          <details open={!home} className="text-sm">
            <summary className="min-h-11 cursor-pointer py-2.5 font-bold text-brand-strong">
              {WEB_PUSH_TEXT.installSummary}
            </summary>
            <ol className="list-decimal space-y-1.5 pl-5 leading-6">
              {WEB_PUSH_TEXT.installSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
        </>
      ) : null}
      {state === "unsupported" ? <Alert tone="warn">{WEB_PUSH_TEXT.unsupported}</Alert> : null}
      {state === "denied" ? <Alert tone="warn">{WEB_PUSH_TEXT.denied}</Alert> : null}
      {state === "off" && registration ? (
        <Button
          loading={busy}
          onClick={() => void run(() => enableWebPush(registration, publicKey))}
        >
          {WEB_PUSH_TEXT.enable}
        </Button>
      ) : null}
      {state === "on" ? (
        <>
          <Alert tone="ok">{WEB_PUSH_TEXT.enabled}</Alert>
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => void run(() => disableWebPush().then(() => "off" as const))}
          >
            {WEB_PUSH_TEXT.disable}
          </Button>
        </>
      ) : null}
      {failed ? <Alert tone="danger">{WEB_PUSH_TEXT.failed}</Alert> : null}
      {home ? (
        <Button variant="ghost" onClick={close}>
          {WEB_PUSH_TEXT.later}
        </Button>
      ) : null}
    </Card>
  );
}

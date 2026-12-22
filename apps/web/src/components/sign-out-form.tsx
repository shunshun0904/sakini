"use client";

import type { ReactNode } from "react";
import { disableWebPush } from "@/lib/web-push-client";

/** 宛先を消すのを待つ長さ。電波が悪くても、ログアウトを止めない */
const WAIT_MS = 3_000;

/**
 * ログアウトのフォーム。iPhone への通知を受け取っている端末では、先にこの端末の宛先を消す
 * （次にこの端末を使う人へ、前の人の通知が届かないように。設計判断 252）
 */
export function SignOutForm({
  action,
  className,
  children,
}: {
  action: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <form
      action={action}
      method="post"
      className={className}
      onSubmit={(event) => {
        // サービスワーカーが動いていない端末（ほとんどの人）は、そのまま送る
        if (!navigator.serviceWorker?.controller) return;
        event.preventDefault();
        const form = event.currentTarget;
        const timeout = new Promise((resolve) => setTimeout(resolve, WAIT_MS));
        void Promise.race([disableWebPush().catch(() => undefined), timeout]).then(() =>
          form.submit(),
        );
      }}
    >
      {children}
    </form>
  );
}

import type { Metadata } from "next";
import { headers } from "next/headers";
import { publicEnv } from "@/lib/env";
import { CaptchaBridge } from "./captcha-bridge";

export const metadata: Metadata = { title: "ロボットによる操作でないことの確認" };

/**
 * スマホアプリの WebView で開く、CAPTCHA（Turnstile）だけの画面（設計判断 109）。
 * アプリでは Turnstile が動かないため、ここで確かめてトークンをアプリへ渡す。
 * 上下のメニューもリンクも置かない（アプリから支払いへ行き着く Web を開かないため。設計判断 70）
 */
export default async function CaptchaPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <main className="flex min-h-dvh items-center justify-center p-2">
      <CaptchaBridge siteKey={publicEnv.turnstileSiteKey} nonce={nonce} />
    </main>
  );
}

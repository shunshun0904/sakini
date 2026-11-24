import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Sakini — 次世代マッチングアプリ",
    template: "%s | Sakini",
  },
  description:
    "次世代マッチングアプリ「Sakini」。出会う前に、あなたのAIとお相手のAIが先に話します。お互いのAIが「相性がよさそう」と判断した人とだけ、やり取りが始まります。",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

/** 共通の土台。上部・下部の表示は、案内の画面（(site)）とアプリの画面（(app)）で分ける */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // CSP の nonce はリクエストごとに変わるため、どの画面もリクエストのたびに描く（設計判断 67）。
  // 前もって作った画面には nonce が付かず、スクリプトが止められてしまう
  await connection();
  return (
    <html lang="ja">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}

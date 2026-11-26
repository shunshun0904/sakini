import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { GoogleAnalytics } from "@/components/google-analytics";
import { isAppView } from "@/lib/app-view";
import { publicEnv } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  // 正規の URL（canonical）などを、本番のドメインの絶対 URL にする
  metadataBase: new URL(publicEnv.siteUrl),
  title: {
    default: "Sakini — 次世代マッチングアプリ",
    template: "%s | Sakini",
  },
  description:
    "次世代マッチングアプリ「Sakini」。出会う前に、あなたのAIとお相手のAIが先に話します。お互いのAIが「相性がよさそう」と判断した人とだけ、やり取りが始まります。",
  // 既定は検索に載せない。公開のページだけが、掲載を始めたときに上書きする（lib/indexing.ts。設計判断 120）
  robots: { index: false, follow: false },
};

// 端末の明暗の設定に合わせて、ブラウザの上部の色も変える（色は globals.css の canvas と同じ。設計判断 116）
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f8f8" },
    { media: "(prefers-color-scheme: dark)", color: "#071012" },
  ],
};

/** 共通の土台。上部・下部の表示は、案内の画面（(site)）とアプリの画面（(app)）で分ける */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // CSP の nonce はリクエストごとに変わるため、どの画面もリクエストのたびに描く（設計判断 67）。
  // 前もって作った画面には nonce が付かず、スクリプトが止められてしまう
  await connection();
  // Google アナリティクス（設計判断 121）：測定 ID があるときだけ。アプリの中で開く Web の画面（?view=app）には置かない
  const gaId = publicEnv.gaMeasurementId;
  const analytics =
    gaId && !(await isAppView())
      ? { id: gaId, nonce: (await headers()).get("x-nonce") ?? undefined }
      : null;
  return (
    <html lang="ja">
      <body className="min-h-dvh antialiased">
        {/* 背景のオーロラ（ゆっくり流れる光。飾りなので読み上げない） */}
        <div className="aurora-backdrop" aria-hidden="true" />
        {children}
        {analytics ? (
          <GoogleAnalytics measurementId={analytics.id} nonce={analytics.nonce} />
        ) : null}
      </body>
    </html>
  );
}

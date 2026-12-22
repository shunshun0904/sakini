import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Zen_Kaku_Gothic_New } from "next/font/google";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { MINOR_PROHIBITED_NOTICE } from "@sakini/shared";
import { GoogleAnalytics } from "@/components/google-analytics";
import { GOOGLE_TAG_HEADER, GOOGLE_TAG_VALUE, gtagScriptUrl } from "@/lib/analytics";
import { isAppView } from "@/lib/app-view";
import { publicEnv } from "@/lib/env";
import { linkPreview } from "@/lib/link-preview";
import "./globals.css";

/*
 * 文字（設計判断 155）：高級感を出すため、全体を細めのゴシック（Zen Kaku Gothic New）にし、ロゴと大きな数字を
 * 欧文のセリフ（Cormorant Garamond）にする。どちらも Google Fonts（SIL Open Font License 1.1）。
 * next/font がビルドのときに取り込み、自分のサーバーから配る（CSP の font-src 'self' のまま）。日本語は文字の範囲ごとに
 * 分かれていて、ページで使う文字の分だけ読み込まれる。CSS 変数は <html> に付け、globals.css で使う。
 * Zen Kaku Gothic New は先読みしない（設計判断 235）：subsets に latin だけを書いても、先読みを止めないと、使わない
 * 文字の分まで約200個のファイルが先読みされる（画面ごとの数は e2e/fonts.spec.ts で見張る）
 */
const zenKakuGothic = Zen_Kaku_Gothic_New({
  weight: ["400", "500", "700"],
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-zen-kaku",
});
const cormorant = Cormorant_Garamond({
  weight: ["500", "600"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-cormorant",
});

export const metadata: Metadata = {
  // 正規の URL（canonical）などを、本番のドメインの絶対 URL にする
  metadataBase: new URL(publicEnv.siteUrl),
  title: {
    default: "Sakini — 次世代マッチングアプリ",
    template: "%s | Sakini",
  },
  description:
    "次世代マッチングアプリ「Sakini」。出会う前に、あなたのAIとお相手のAIが数日かけて話します。その会話を読んで、お互いに「いいね」した人とだけ、やり取りが始まります。" +
    `${MINOR_PROHIBITED_NOTICE}。`,
  // 既定は検索に載せない。公開のページだけが、掲載を始めたときに上書きする（lib/indexing.ts。設計判断 120）
  robots: { index: false, follow: false },
  // リンクを LINE や X に貼ったときの絵と文（設計判断 246）。題と説明は、画面ごとの title・description を使う
  ...linkPreview("top"),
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
  const requestHeaders = await headers();
  const analytics =
    gaId && !(await isAppView())
      ? {
          id: gaId,
          nonce: requestHeaders.get("x-nonce") ?? undefined,
          // 最初の HTML に Google タグを置くか（proxy.ts が、読み込まない画面のほかで印を付ける）
          inHead: requestHeaders.get(GOOGLE_TAG_HEADER) === GOOGLE_TAG_VALUE,
        }
      : null;
  return (
    <html lang="ja" className={`${zenKakuGothic.variable} ${cormorant.variable}`}>
      <body className="min-h-dvh antialiased">
        {/*
          Google タグ（gtag.js）は、Google のヘルプのとおり最初の HTML の <head> に置く（React は、async の外部
          スクリプトを <head> に移し、同じ src を1つにまとめる）。next/script や @next/third-parties の GoogleAnalytics は
          画面を開いたあとに読み込むため、最初の HTML に入らない。CSP の nonce を付け、script-src は広げない。
          ここで読み込むのはタグだけで、送る内容（page_view など）は GoogleAnalytics が決める
        */}
        {analytics?.inHead ? (
          <script async src={gtagScriptUrl(analytics.id)} nonce={analytics.nonce} />
        ) : null}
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

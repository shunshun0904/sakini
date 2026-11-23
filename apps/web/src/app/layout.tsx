import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "サキニ — あなたのAIが、先に話しておきました",
    template: "%s | サキニ",
  },
  description:
    "あなたのAIが、あなたの代わりにお相手のAIと先に話し、相性がよさそうなお相手だけを紹介するマッチングアプリです。",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

/** 共通の土台。上部・下部の表示は、案内の画面（(site)）とアプリの画面（(app)）で分ける */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}

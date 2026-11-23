import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "サキニ — あなたのAIが、先に話しておきました",
    template: "%s | サキニ",
  },
  description:
    "AIエージェント同士があなたの代わりに先に会話し、相性が合うと判定した相手だけを提案するサービスです。",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#faf6f1",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  return (
    <html lang="ja">
      <body className="min-h-dvh antialiased">
        <SiteHeader signedIn={signedIn} />
        <main className="mx-auto w-full max-w-md px-4 pt-6">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}

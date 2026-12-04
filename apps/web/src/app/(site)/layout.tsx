import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { SiteNotice } from "@/components/site-notice";
import { isAppView } from "@/lib/app-view";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** 案内・手続き・規約・管理の画面 */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  // スマホアプリから開いた規約などは、上下のメニュー（料金プランなどへのリンク）を出さない（設計判断 70）
  if (await isAppView()) {
    return (
      <>
        <SiteNotice />
        <main className="site-column mx-auto w-full max-w-md px-4 pb-12 pt-6">{children}</main>
      </>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  return (
    <>
      <SiteHeader signedIn={signedIn} />
      <SiteNotice />
      <main className="site-column mx-auto w-full max-w-md px-4 pt-6">{children}</main>
      <SiteFooter />
    </>
  );
}

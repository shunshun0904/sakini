import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { SiteNotice } from "@/components/site-notice";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** 案内・手続き・規約・管理の画面 */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  return (
    <>
      <SiteHeader signedIn={signedIn} />
      <SiteNotice />
      <main className="mx-auto w-full max-w-md px-4 pt-6">{children}</main>
      <SiteFooter />
    </>
  );
}

import type { Metadata } from "next";
import { PATHS } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { publicPageMetadata } from "@/lib/indexing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = publicPageMetadata(PATHS.contact, { title: "お問い合わせ" });

export default async function ContactPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();

  return (
    <div>
      {/* 返信の期限は書かない（運営の人手で、期限を約束できないため。オーナーの判断。アプリもこの画面を開く） */}
      <PageTitle
        title="お問い合わせ"
        lead="サービスについてのご質問、トラブルのご報告はこちらからお送りください。内容を確認のうえ、入力いただいたメールアドレスへ返信します。お返事までお時間をいただくことがあります。"
      />
      <ContactForm defaultEmail={data.user?.email ?? ""} />
    </div>
  );
}

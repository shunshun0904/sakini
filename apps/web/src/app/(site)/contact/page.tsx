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
      <PageTitle
        title="お問い合わせ"
        lead="サービスについてのご質問、トラブルのご報告はこちらからお送りください。通常3営業日以内に、入力いただいたメールアドレスへ返信します。"
      />
      <ContactForm defaultEmail={data.user?.email ?? ""} />
    </div>
  );
}

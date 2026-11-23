import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PATHS } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { isOperator } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "二要素認証" };

/**
 * 運営者の二要素認証（認証アプリの TOTP）。管理画面に入る前に通る。
 * 初めてのときは認証アプリに登録し、2回目からは6桁のコードを入れる。
 */
export default async function OperatorMfaPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect(`${PATHS.login}?next=${PATHS.operatorMfa}`);
  if (!isOperator(data.user)) notFound();
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel === "aal2") redirect(PATHS.admin);

  return (
    <div className="space-y-6">
      <PageTitle
        title="二要素認証"
        lead="管理画面では身分証などの大切な情報を扱うため、認証アプリによる二要素認証が必要です。"
      />
      <MfaForm />
    </div>
  );
}

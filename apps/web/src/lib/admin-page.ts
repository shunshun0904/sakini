import "server-only";
import { PATHS } from "@sakini/shared";
import { notFound, redirect } from "next/navigation";
import { isOperator } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * 管理画面のガード。運営者ロールでなければ 404 を返す（管理画面の存在を知らせない）。
 * 二要素認証（aal2）がまだなら、二要素認証の画面へ送る。
 * 運営者と確認できたら service role のクライアントを返す。
 */
export async function requireOperatorPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect(`${PATHS.login}?next=${PATHS.admin}`);
  if (!isOperator(data.user)) notFound();
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel !== "aal2") redirect(PATHS.operatorMfa);
  return { operator: data.user, admin: createSupabaseAdminClient() };
}

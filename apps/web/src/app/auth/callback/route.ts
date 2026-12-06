import { isOAuthCancel, isOAuthLoginProvider } from "@sakini/shared";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { rememberLogin } from "@/lib/last-login";
import { safeNextPath } from "@/lib/redirect";
import { redirectToPath } from "@/lib/redirect-response";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * ほかのサービスのアカウントでのログイン（Google・LINE・X・Facebook・Apple。OAuth、PKCE）から戻ってきたときにセッションを
 * 確立する（設計判断 210・212・213・214・215）。via は、ログインの画面が戻り先に付けた、押したボタンのサービスの名前
 * （失敗の文言と、前回のログインの方法〔設計判断 216〕に使う）。
 * Apple は、結果を Supabase へフォームで送る（form_post）が、Supabase からここへは、ほかと同じく GET で戻る
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));
  const via = searchParams.get("via");

  // 相手の画面でキャンセルして戻った：何も知らせずにログインの画面へ戻す
  if (!code && isOAuthCancel(searchParams.get("error"), searchParams.get("error_code"))) {
    return redirectToPath(`/login?next=${encodeURIComponent(next)}`);
  }

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // ログインの画面に「前回は◯◯でログインしました。」と出す（設計判断 216）
      if (isOAuthLoginProvider(via)) {
        rememberLogin(await cookies(), via, request.nextUrl.protocol === "https:");
      }
      return redirectToPath(next);
    }
    console.warn("[auth/callback] exchangeCodeForSession failed", error.message);
  }

  return redirectToPath(
    `/login?error=oauth_failed${isOAuthLoginProvider(via) ? `&via=${via}` : ""}`,
  );
}

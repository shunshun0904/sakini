import { isOAuthCancel } from "@sakini/shared";
import type { NextRequest } from "next/server";
import { safeNextPath } from "@/lib/redirect";
import { redirectToPath } from "@/lib/redirect-response";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Google ログイン（OAuth、PKCE）から戻ってきたときにセッションを確立する */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  // Google の画面でキャンセルして戻った：何も知らせずにログインの画面へ戻す（設計判断 210）
  if (!code && isOAuthCancel(searchParams.get("error"), searchParams.get("error_code"))) {
    return redirectToPath(`/login?next=${encodeURIComponent(next)}`);
  }

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return redirectToPath(next);
    console.warn("[auth/callback] exchangeCodeForSession failed", error.message);
  }

  return redirectToPath("/login?error=oauth_failed");
}

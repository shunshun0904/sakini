import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Google ログイン（OAuth、PKCE）から戻ってきたときにセッションを確立する */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, request.nextUrl.origin));
    console.warn("[auth/callback] exchangeCodeForSession failed", error.message);
  }

  return NextResponse.redirect(new URL("/login?error=oauth_failed", request.nextUrl.origin));
}

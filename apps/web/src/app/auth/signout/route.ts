import { SIGNED_OUT_LOGIN_PATH } from "@sakini/shared";
import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import { redirectToPath } from "@/lib/redirect-response";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * POST /auth/signout：ログアウトして、ログインの画面に移る。
 * ログインの画面に「ログアウトしました。」と出す（トップに戻るだけでは分かりにくかった。設計判断 160）
 */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof HttpError) return new NextResponse(null, { status: 403 });
    throw error;
  }
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  return redirectToPath(SIGNED_OUT_LOGIN_PATH, 303);
}

import { SIGNED_OUT_LOGIN_PATH, switchBackLastLogin } from "@sakini/shared";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import { updateLastLogin } from "@/lib/last-login";
import { redirectToPath } from "@/lib/redirect-response";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * POST /auth/signout：ログアウトして、ログインの画面に移る。
 * ログインの画面に「ログアウトしました。」と出す（トップに戻るだけでは分かりにくかった。設計判断 160）。
 * ?switch=previous は、別のアカウントの注意の「ログアウトして◯◯でログインし直す」から。前の方法を前回のログインに
 * 戻し、ログインの画面でその方法の案内と印を出す（設計判断 216）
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
  if (request.nextUrl.searchParams.get("switch") === "previous") {
    updateLastLogin(await cookies(), switchBackLastLogin, request.nextUrl.protocol === "https:");
  }
  return redirectToPath(SIGNED_OUT_LOGIN_PATH, 303);
}

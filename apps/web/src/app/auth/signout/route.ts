import { PATHS, SIGNED_OUT_LOGIN_PATH, switchBackLastLogin } from "@sakini/shared";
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
 * 戻し、ログインの画面でその方法の案内と印を出す（設計判断 216）。
 * ?scope=all は、すべての端末からのログアウト（プッシュ通知の宛先も消す）。?next=settings は、メールアドレスの変更の
 * 前のログインし直し（ログインの後に設定へ戻る）。どちらも設計判断 238
 */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
  } catch (error) {
    if (error instanceof HttpError) return new NextResponse(null, { status: 403 });
    throw error;
  }
  const supabase = await createSupabaseServerClient();
  const params = request.nextUrl.searchParams;
  if (params.get("scope") === "all") {
    const { error } = await supabase.rpc("sign_out_all_devices");
    // 切れなかったのに「ログアウトしました」と出さない（ほかの端末が残っていることに気づけないため）
    if (error) return redirectToPath(`${PATHS.settings}?signout=failed`, 303);
  }
  await supabase.auth.signOut({ scope: "local" });
  if (params.get("switch") === "previous") {
    updateLastLogin(await cookies(), switchBackLastLogin, request.nextUrl.protocol === "https:");
  }
  const next = params.get("next") === "settings" ? `&next=${PATHS.settings}` : "";
  return redirectToPath(`${SIGNED_OUT_LOGIN_PATH}${next}`, 303);
}

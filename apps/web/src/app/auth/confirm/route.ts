import { PATHS } from "@sakini/shared";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { syncBillingEmail } from "@/lib/billing";
import { safeNextPath } from "@/lib/redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const OTP_TYPES: readonly EmailOtpType[] = [
  "email",
  "magiclink",
  "signup",
  "invite",
  "recovery",
  "email_change",
];

function redirectTo(request: NextRequest, path: string) {
  return NextResponse.redirect(new URL(path, request.nextUrl.origin));
}

/**
 * メールのリンク（/auth/confirm?token_hash=…&type=email）を検証してログインする。
 * PKCE と違い、リンクを別のブラウザで開いても使える。
 * メールアドレスの変更の確認（type=email_change。設計判断 82）は、済んだことを伝えるページへ移す
 * （アプリの人もメールのリンクから開くので、ログインが要らないページにする）
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = safeNextPath(searchParams.get("next"));

  // リンクの形が違うときは、確かめずに無効として扱う。ログインできるかは、必ず下の verifyOtp
  // （Supabase がトークンを確かめる）で決まる
  if (!tokenHash || !type || !OTP_TYPES.includes(type)) {
    return redirectTo(request, "/login?error=link_invalid");
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    console.warn("[auth/confirm] verifyOtp failed", error.message);
    return type === "email_change"
      ? redirectTo(request, `${PATHS.emailChanged}?status=invalid`)
      : redirectTo(request, "/login?error=link_invalid");
  }

  if (type === "email_change") {
    const user = data.user;
    // 新しいメールアドレスで確かめたら変わる。前のメールアドレスでも確かめる設定（Secure email change）の
    // ときは、片方だけでは変わらない（user.new_email が残るか、ログインの状態が返らない）
    const done = Boolean(user?.email) && !user?.new_email && data.session !== null;
    if (done && user?.email) await syncBillingEmail(supabase, user.id, user.email);
    return redirectTo(request, `${PATHS.emailChanged}${done ? "" : "?status=pending"}`);
  }

  return redirectTo(request, next);
}

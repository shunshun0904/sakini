import "server-only";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { publicEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type RequestAuth = {
  user: User;
  /** 利用者の権限で動く（RLS が効く）クライアント */
  supabase: SupabaseClient<Database>;
  via: "cookie" | "bearer";
};

/**
 * API の認証。Expo アプリは Authorization: Bearer <アクセストークン>、Web は Cookie のセッション。
 * どちらも Supabase Auth でトークンを検証する。
 */
export async function getRequestAuth(request: Request): Promise<RequestAuth | null> {
  const header = request.headers.get("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (!token) return null;
    const supabase = createClient<Database>(
      publicEnv.supabaseUrl,
      publicEnv.supabasePublishableKey,
      {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      },
    );
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return null;
    return { user: data.user, supabase, via: "bearer" };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { user: data.user, supabase, via: "cookie" };
}

/**
 * ログイン必須の API で使う。Cookie 認証で状態を変える要求は、別サイトからの送信（CSRF）を防ぐため
 * Origin が自サイトと一致することを確かめる。
 */
export async function requireRequestAuth(request: Request): Promise<RequestAuth> {
  const auth = await getRequestAuth(request);
  if (!auth) throw new HttpError("unauthorized");

  if (auth.via === "cookie" && request.method !== "GET" && request.method !== "HEAD") {
    assertSameOrigin(request);
  }
  return auth;
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return; // 同一オリジンの fetch でも Origin を付けないブラウザがある（SameSite=Lax の Cookie で守る）
  const requestUrl = new URL(request.url);
  const allowed = new Set([requestUrl.origin, publicEnv.siteUrl]);
  if (!allowed.has(origin)) {
    throw new HttpError("forbidden", "別のサイトからの操作は受け付けていません。");
  }
}

export function isOperator(user: User): boolean {
  return (user.app_metadata as { role?: unknown } | undefined)?.role === "operator";
}

/** 運営者ロール（app_metadata.role = "operator"）が必要な API で使う */
export async function requireOperator(request: Request): Promise<RequestAuth> {
  const auth = await requireRequestAuth(request);
  if (!isOperator(auth.user)) throw new HttpError("forbidden", "運営者のみが行える操作です。");
  return auth;
}

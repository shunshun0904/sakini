import { NextResponse, type NextRequest } from "next/server";
import {
  APP_VIEW_VALUE,
  REFERRAL_COOKIE,
  normalizeReferralCode,
  wantsAppView,
} from "@sakini/shared";
import { APP_VIEW_HEADER } from "@/lib/app-view";
import { contentSecurityPolicy, createNonce } from "@/lib/csp";
import { publicEnv } from "@/lib/env";
import { updateSession } from "@/lib/supabase/proxy";

/** 招待リンク（/invite/<コード>）を開いたら、登録の同意の画面まで招待コードを覚えておく（30日） */
const INVITE_PATH = /^\/invite\/([^/]+)\/?$/;
const INVITE_MAX_AGE = 30 * 24 * 60 * 60;

/** ログインが必要な画面。未ログインならログイン画面へ送る（楽観的な判定。最終判断は各ページ） */
const PROTECTED_PREFIXES = [
  "/onboarding",
  "/waitlist",
  "/home",
  "/discover",
  "/proposals",
  "/messages",
  "/feedback",
  "/settings",
  "/membership",
  "/admin",
  "/operator",
];

export async function proxy(request: NextRequest) {
  // Content-Security-Policy（設計判断 67）。リクエストごとに nonce を作り、リクエストの見出しに載せると、
  // Next.js が描くときに自分のスクリプトへ同じ nonce を付ける（updateSession がこの見出しを引き継ぐ）
  const nonce = createNonce();
  const csp = contentSecurityPolicy({
    nonce,
    supabaseUrl: publicEnv.supabaseUrl,
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    isDev: process.env.NODE_ENV === "development",
    https: publicEnv.siteUrl.startsWith("https://"),
    turnstile: publicEnv.turnstileSiteKey !== "",
    googleAnalytics: publicEnv.gaMeasurementId !== "",
  });
  request.headers.set("x-nonce", nonce);
  request.headers.set("content-security-policy", csp);

  // スマホアプリ用の表示（設計判断 70）。決めた画面で ?view=app のときだけ。外から送られた見出しは使わない
  request.headers.delete(APP_VIEW_HEADER);
  if (wantsAppView(request.nextUrl.pathname, request.nextUrl.searchParams)) {
    request.headers.set(APP_VIEW_HEADER, APP_VIEW_VALUE);
  }

  const { response, userId } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (isProtected && !userId) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    const redirect = NextResponse.redirect(url);
    // セッション更新で書かれた Cookie（サインアウトの削除など）を引き継ぐ
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  const invite = INVITE_PATH.exec(pathname);
  const inviteCode = invite ? normalizeReferralCode(decodeURIComponent(invite[1] ?? "")) : null;
  if (inviteCode) {
    response.cookies.set(REFERRAL_COOKIE, inviteCode, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: INVITE_MAX_AGE,
    });
  }

  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // 静的ファイル・画像最適化・ホーム画面に追加するときの設定（manifest）・検索エンジン向けの robots.txt と
    // サイトマップ（設計判断 120）と、ロードバランサーの見張り（/api/health/live。セッションを見ない）は除く
    "/((?!_next/static|_next/image|api/health/live|favicon.ico|icon.svg|robots.txt|sitemap.xml|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};

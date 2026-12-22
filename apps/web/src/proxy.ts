import { NextResponse, type NextRequest } from "next/server";
import {
  APP_VIEW_VALUE,
  ATTRIBUTION_COOKIE,
  ATTRIBUTION_WINDOW_DAYS,
  REFERRAL_COOKIE,
  attributionFromQuery,
  encodeAttributionCookie,
  normalizeReferralCode,
  wantsAppView,
} from "@sakini/shared";
import { GOOGLE_TAG_HEADER, GOOGLE_TAG_VALUE, isAnalyticsExcluded } from "@/lib/analytics";
import { APP_VIEW_HEADER } from "@/lib/app-view";
import {
  corporateContentSecurityPolicy,
  corporateFileName,
  isCorporateDirPath,
  isCorporateHost,
  readCorporateFile,
} from "@/lib/corporate-site";
import { contentSecurityPolicy, createNonce } from "@/lib/csp";
import { publicEnv } from "@/lib/env";
import { updateSession } from "@/lib/supabase/proxy";

/** 招待リンク（/invite/<コード>）を開いたら、登録の同意の画面まで招待コードを覚えておく（30日） */
const INVITE_PATH = /^\/invite\/([^/]+)\/?$/;
const INVITE_MAX_AGE = 30 * 24 * 60 * 60;

/** 広告などのリンクから来たことを覚えておく長さ（設計判断 129。オーナーの判断で30日） */
const ATTRIBUTION_MAX_AGE = ATTRIBUTION_WINDOW_DAYS * 24 * 60 * 60;

/** ログインが必要な画面。未ログインならログイン画面へ送る（楽観的な判定。最終判断は各ページ） */
const PROTECTED_PREFIXES = [
  "/onboarding",
  "/waitlist",
  "/already-registered",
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

/**
 * サキニのホスト名では、セッションも CSP も付けずにそのまま出すもの（検索エンジン向けの robots.txt とサイトマップ、
 * ホーム画面に追加するときの設定、通知を受け取るサービスワーカー、一番上の階層の画像）。前は matcher で除いていたが、企業サイトのホスト名では
 * 企業サイトのファイルか 404 にするため、proxy まで通す（設計判断 181）
 */
const PASS_THROUGH =
  /^\/(?:robots\.txt|sitemap\.xml|manifest\.webmanifest|sw\.js|[^/]+\.(?:svg|png|jpg|jpeg|gif|webp|ico))$/;

/**
 * 企業サイト（設計判断 181）：企業サイトのホスト名で開いたら、一覧にあるファイル（public/corporate）だけを、
 * ここで読んで返す。サキニの画面・API・Cookie は使わない。CSP は企業サイト用（Google Fonts を許す）
 */
async function corporateResponse(request: NextRequest): Promise<NextResponse> {
  const csp = corporateContentSecurityPolicy({ https: publicEnv.siteUrl.startsWith("https://") });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse(null, {
      status: 405,
      headers: { Allow: "GET, HEAD", "Content-Security-Policy": csp },
    });
  }
  const name = corporateFileName(request.nextUrl.pathname);
  if (!name) {
    return new NextResponse("ページが見つかりません", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Security-Policy": csp },
    });
  }
  const file = await readCorporateFile(name);
  const headers = {
    "Content-Type": file.contentType,
    // public のファイルと同じく、毎回 ETag で新しいかを確かめさせる
    "Cache-Control": "public, max-age=0",
    ETag: file.etag,
    "Content-Security-Policy": csp,
  };
  if (request.headers.get("if-none-match") === file.etag) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(request.method === "HEAD" ? null : file.body, {
    status: 200,
    headers: { ...headers, "Content-Length": String(file.body.byteLength) },
  });
}

export async function proxy(request: NextRequest) {
  // 企業サイトのホスト名（CORPORATE_HOST。Terraform の corporate_domain）で開いたときは、企業サイトだけを出す（設計判断 181）
  if (isCorporateHost(request.headers.get("host"), process.env.CORPORATE_HOST)) {
    return corporateResponse(request);
  }
  // サキニのホスト名では、企業サイトのファイルを出さない
  if (isCorporateDirPath(request.nextUrl.pathname)) {
    return new NextResponse(null, { status: 404 });
  }
  if (PASS_THROUGH.test(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  // Content-Security-Policy（設計判断 67）。リクエストごとに nonce を作り、リクエストの見出しに載せると、
  // Next.js が描くときに自分のスクリプトへ同じ nonce を付ける（updateSession がこの見出しを引き継ぐ）
  const nonce = createNonce();
  const googleAnalytics = publicEnv.gaMeasurementId !== "";
  const csp = contentSecurityPolicy({
    nonce,
    supabaseUrl: publicEnv.supabaseUrl,
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    isDev: process.env.NODE_ENV === "development",
    https: publicEnv.siteUrl.startsWith("https://"),
    turnstile: publicEnv.turnstileSiteKey !== "",
    googleAnalytics,
  });
  request.headers.set("x-nonce", nonce);
  request.headers.set("content-security-policy", csp);

  // スマホアプリ用の表示（設計判断 70）。決めた画面で ?view=app のときだけ。外から送られた見出しは使わない
  request.headers.delete(APP_VIEW_HEADER);
  if (wantsAppView(request.nextUrl.pathname, request.nextUrl.searchParams)) {
    request.headers.set(APP_VIEW_HEADER, APP_VIEW_VALUE);
  }

  // Google タグを最初の HTML に置く印（設計判断 121）。読み込まない画面（管理画面など）には載せない。
  // 外から送られた見出しは使わない（?view=app の画面には、layout が置かない）
  request.headers.delete(GOOGLE_TAG_HEADER);
  if (googleAnalytics && !isAnalyticsExcluded(request.nextUrl.pathname)) {
    request.headers.set(GOOGLE_TAG_HEADER, GOOGLE_TAG_VALUE);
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

  // 広告の効果測定（設計判断 129）：utm 付きのリンクで画面を開いたら、来た元を覚えておく（最後に来た広告で上書きする）。
  // 登録の同意（/api/consent）で読んで記録し、消す。値は決まった形のものだけを使う（@sakini/shared の attribution）
  if (request.method === "GET" && !pathname.startsWith("/api/")) {
    const attribution = attributionFromQuery(search);
    if (attribution) {
      response.cookies.set(ATTRIBUTION_COOKIE, encodeAttributionCookie(attribution, Date.now()), {
        httpOnly: true,
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
        path: "/",
        maxAge: ATTRIBUTION_MAX_AGE,
      });
    }
  }

  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // 静的ファイル・画像最適化・下の階層の画像（企業サイトの public/corporate は除かない）と、ロードバランサーの
    // 見張り（/api/health/live。セッションを見ない）は除く。robots.txt・サイトマップ（設計判断 120）・manifest・
    // 一番上の階層の画像は、企業サイトのホスト名で出し分けるため通し、サキニのホスト名では PASS_THROUGH で
    // そのまま出す（設計判断 181）
    "/((?!_next/static|_next/image|api/health/live|(?!corporate/)[^/]+/.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};

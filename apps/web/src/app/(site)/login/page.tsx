import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import {
  EMAIL_CHANGE_TEXT,
  LAST_LOGIN_TEXT,
  OAUTH_FAILED_TEXT,
  OAUTH_LOGIN_TEXT,
  PATHS,
  SIGNED_OUT_TEXT,
  isOAuthLoginProvider,
  lastLoginToShow,
} from "@sakini/shared";
import { PhaseBadge } from "@/components/phase-badge";
import { PageTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { publicEnv } from "@/lib/env";
import { readLastLogin } from "@/lib/last-login";
import { enabledOAuthProviders } from "@/lib/oauth-login";
import { safeNextPath } from "@/lib/redirect";
import { getServicePhase } from "@/lib/service-phase";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "登録・ログイン" };

const LINK_INVALID_MESSAGE =
  "ログイン用のリンクが無効か、有効期限が切れています。もう一度メールを送ってください。";

/** ログインの画面に知らせる失敗（error と、Google・LINE・X・Facebook・Apple から戻ったときの via。/auth/callback が付ける） */
function errorMessage(error: unknown, via: unknown): string | null {
  if (error === "link_invalid") return LINK_INVALID_MESSAGE;
  if (error === "oauth_failed") {
    return isOAuthLoginProvider(via) ? OAUTH_LOGIN_TEXT[via].failed : OAUTH_FAILED_TEXT;
  }
  return null;
}

export default async function LoginPage(props: PageProps<"/login">) {
  const [searchParams, phase] = await Promise.all([props.searchParams, getServicePhase()]);
  const next = safeNextPath(typeof searchParams.next === "string" ? searchParams.next : null);
  const error = errorMessage(searchParams.error, searchParams.via);
  // ログアウトのあとに移ってきたとき（/auth/signout。設計判断 160）
  const signedOut = searchParams.signed_out === "1";
  const oauthProviders = enabledOAuthProviders();
  // 前回のログインの方法（このブラウザの Cookie。いま使えない方法は出さない。設計判断 216）
  const lastMethod = lastLoginToShow(readLastLogin(await cookies()), oauthProviders);

  return (
    <div>
      <PhaseBadge phase={phase} />
      <PageTitle
        title="登録・ログイン"
        lead="メールアドレスに届くリンクから、登録とログインができます。パスワードは不要です。"
      />
      {error ? (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : signedOut ? (
        <div className="mb-4">
          <Alert tone="ok">{SIGNED_OUT_TEXT}</Alert>
        </div>
      ) : null}
      {lastMethod ? (
        <div className="mb-4">
          <Alert tone="info">{LAST_LOGIN_TEXT.notice(lastMethod)}</Alert>
        </div>
      ) : null}
      <LoginForm
        next={next}
        oauthProviders={oauthProviders}
        lastMethod={lastMethod}
        siteUrl={publicEnv.siteUrl}
        turnstileSiteKey={publicEnv.turnstileSiteKey}
        nonce={(await headers()).get("x-nonce") ?? undefined}
      />
      <p className="mt-6 text-xs text-muted">
        {EMAIL_CHANGE_TEXT.lost}
        <Link href={PATHS.contact} className="ml-1 text-brand-strong underline">
          お問い合わせ
        </Link>
      </p>
    </div>
  );
}

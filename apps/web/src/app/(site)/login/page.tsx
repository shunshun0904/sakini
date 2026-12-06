import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { EMAIL_CHANGE_TEXT, GOOGLE_LOGIN_TEXT, PATHS, SIGNED_OUT_TEXT } from "@sakini/shared";
import { PhaseBadge } from "@/components/phase-badge";
import { PageTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { publicEnv } from "@/lib/env";
import { safeNextPath } from "@/lib/redirect";
import { getServicePhase } from "@/lib/service-phase";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "登録・ログイン" };

const ERROR_MESSAGES: Record<string, string> = {
  link_invalid:
    "ログイン用のリンクが無効か、有効期限が切れています。もう一度メールを送ってください。",
  oauth_failed: GOOGLE_LOGIN_TEXT.failed,
};

export default async function LoginPage(props: PageProps<"/login">) {
  const [searchParams, phase] = await Promise.all([props.searchParams, getServicePhase()]);
  const next = safeNextPath(typeof searchParams.next === "string" ? searchParams.next : null);
  const errorKey = typeof searchParams.error === "string" ? searchParams.error : null;
  // ログアウトのあとに移ってきたとき（/auth/signout。設計判断 160）
  const signedOut = searchParams.signed_out === "1";

  return (
    <div>
      <PhaseBadge phase={phase} />
      <PageTitle
        title="登録・ログイン"
        lead="メールアドレスに届くリンクから、登録とログインができます。パスワードは不要です。"
      />
      {errorKey && ERROR_MESSAGES[errorKey] ? (
        <div className="mb-4">
          <Alert tone="danger">{ERROR_MESSAGES[errorKey]}</Alert>
        </div>
      ) : signedOut ? (
        <div className="mb-4">
          <Alert tone="ok">{SIGNED_OUT_TEXT}</Alert>
        </div>
      ) : null}
      <LoginForm
        next={next}
        googleEnabled={publicEnv.googleAuthEnabled}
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

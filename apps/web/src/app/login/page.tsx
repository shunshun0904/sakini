import type { Metadata } from "next";
import { PageTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { publicEnv } from "@/lib/env";
import { safeNextPath } from "@/lib/redirect";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "登録・ログイン" };

const ERROR_MESSAGES: Record<string, string> = {
  link_invalid:
    "ログイン用のリンクが無効か、有効期限が切れています。もう一度メールを送ってください。",
  oauth_failed: "Googleでのログインに失敗しました。もう一度お試しください。",
};

export default async function LoginPage(props: PageProps<"/login">) {
  const searchParams = await props.searchParams;
  const next = safeNextPath(typeof searchParams.next === "string" ? searchParams.next : null);
  const errorKey = typeof searchParams.error === "string" ? searchParams.error : null;

  return (
    <div>
      <PageTitle
        title="登録・ログイン"
        lead="メールアドレスに届くリンクから、登録とログインができます。パスワードは不要です。"
      />
      {errorKey && ERROR_MESSAGES[errorKey] ? (
        <div className="mb-4">
          <Alert tone="danger">{ERROR_MESSAGES[errorKey]}</Alert>
        </div>
      ) : null}
      <LoginForm
        next={next}
        googleEnabled={publicEnv.googleAuthEnabled}
        siteUrl={publicEnv.siteUrl}
      />
    </div>
  );
}

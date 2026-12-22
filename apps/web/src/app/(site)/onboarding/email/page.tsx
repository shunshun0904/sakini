import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { EMAIL_REGISTRATION_TEXT, PATHS, previousLoginToWarn } from "@sakini/shared";
import { OtherAccountNotice } from "@/components/other-account-notice";
import { Button } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";
import { readLastLogin } from "@/lib/last-login";
import { enabledOAuthProviders } from "@/lib/oauth-login";
import { requirePageAccess } from "@/lib/onboarding";
import { EmailRegistration } from "./email-registration";
import { SignOutForm } from "@/components/sign-out-form";

export const metadata: Metadata = { title: EMAIL_REGISTRATION_TEXT.title };

/**
 * メールアドレスの登録（設計判断 211）。LINE・X など、メールアドレスを受け取れないログインで入った人が、
 * 同意の画面より前に通る。確認のメールのボタンを押すと登録が済み、登録の続き（同意の画面）へ進める。
 * メールアドレスがある人は開けない（次に進む画面へ移す）
 */
export default async function EmailRegistrationPage() {
  const { user, state } = await requirePageAccess(PATHS.email);
  // 前回と違う方法でログインして、新しいアカウントの登録を始めたときの注意（設計判断 216）
  const previousLogin =
    state.profile.consented_at === null
      ? previousLoginToWarn(readLastLogin(await cookies()), enabledOAuthProviders())
      : null;

  return (
    <div className="space-y-6">
      <PageTitle title={EMAIL_REGISTRATION_TEXT.title} lead={EMAIL_REGISTRATION_TEXT.lead} />
      {previousLogin ? <OtherAccountNotice previous={previousLogin} /> : null}
      <EmailRegistration pendingEmail={user.new_email ?? null} />
      <p className="text-sm text-muted">
        {EMAIL_REGISTRATION_TEXT.leave}{" "}
        <Link href={PATHS.settings} className="underline">
          設定へ
        </Link>
      </p>
      <SignOutForm action="/auth/signout">
        <Button type="submit" variant="secondary">
          {EMAIL_REGISTRATION_TEXT.signOut}
        </Button>
      </SignOutForm>
    </div>
  );
}

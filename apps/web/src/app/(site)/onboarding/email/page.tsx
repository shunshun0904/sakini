import type { Metadata } from "next";
import Link from "next/link";
import { EMAIL_REGISTRATION_TEXT, PATHS } from "@sakini/shared";
import { Button } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { EmailRegistration } from "./email-registration";

export const metadata: Metadata = { title: EMAIL_REGISTRATION_TEXT.title };

/**
 * メールアドレスの登録（設計判断 211）。LINE・X など、メールアドレスを受け取れないログインで入った人が、
 * 同意の画面より前に通る。確認のメールのボタンを押すと登録が済み、登録の続き（同意の画面）へ進める。
 * メールアドレスがある人は開けない（次に進む画面へ移す）
 */
export default async function EmailRegistrationPage() {
  const { user } = await requirePageAccess(PATHS.email);

  return (
    <div className="space-y-6">
      <PageTitle title={EMAIL_REGISTRATION_TEXT.title} lead={EMAIL_REGISTRATION_TEXT.lead} />
      <EmailRegistration pendingEmail={user.new_email ?? null} />
      <p className="text-sm text-muted">
        {EMAIL_REGISTRATION_TEXT.leave}{" "}
        <Link href={PATHS.settings} className="underline">
          設定へ
        </Link>
      </p>
      <form action="/auth/signout" method="post">
        <Button type="submit" variant="secondary">
          {EMAIL_REGISTRATION_TEXT.signOut}
        </Button>
      </form>
    </div>
  );
}

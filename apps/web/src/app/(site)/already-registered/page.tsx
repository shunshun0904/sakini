import type { Metadata } from "next";
import { ALREADY_REGISTERED_TEXT, PATHS } from "@sakini/shared";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { SignOutForm } from "@/components/sign-out-form";

export const metadata: Metadata = { title: ALREADY_REGISTERED_TEXT.title };

/**
 * 同じメールの受信箱で、すでに登録されている人の画面（設計判断 185）。
 * 前のアカウントでログインし直してもらう。前のアカウントのメールアドレスは出さない
 */
export default async function AlreadyRegisteredPage() {
  await requirePageAccess(PATHS.alreadyRegistered);

  return (
    <div className="space-y-6">
      <PageTitle title={ALREADY_REGISTERED_TEXT.title} />
      <Card>
        <p className="text-sm">{ALREADY_REGISTERED_TEXT.body}</p>
        <p className="mt-3 text-sm text-muted">{ALREADY_REGISTERED_TEXT.help}</p>
      </Card>
      <SignOutForm action="/auth/signout">
        <Button type="submit">{ALREADY_REGISTERED_TEXT.signOut}</Button>
      </SignOutForm>
      <ButtonLink href={PATHS.contact} variant="secondary">
        お問い合わせ
      </ButtonLink>
    </div>
  );
}

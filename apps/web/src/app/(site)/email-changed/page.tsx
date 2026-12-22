import type { Metadata } from "next";
import { EMAIL_REGISTRATION_TEXT, PATHS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "メールアドレスの変更" };

/**
 * メールアドレスの変更の確認のリンクを開いたあと（設計判断 82）。ログインしていなくても開ける。
 * アプリの人もメールのリンクからここに来るので、アプリに戻るよう案内する。
 * メールアドレスのない人の登録（設計判断 211）も、同じ仕組みなのでここに来る（status=registered・purpose=register）
 */
export default async function EmailChangedPage(props: PageProps<"/email-changed">) {
  const { status, purpose } = await props.searchParams;

  if (status === "registered") {
    return (
      <div className="space-y-6">
        <PageTitle title={EMAIL_REGISTRATION_TEXT.title} />
        <Alert tone="ok" title={EMAIL_REGISTRATION_TEXT.done}>
          {EMAIL_REGISTRATION_TEXT.doneBody}
        </Alert>
        <p className="text-sm text-muted">{EMAIL_REGISTRATION_TEXT.doneApp}</p>
        <ButtonLink href={PATHS.onboarding}>{EMAIL_REGISTRATION_TEXT.continue}</ButtonLink>
      </div>
    );
  }
  if (status === "invalid" && purpose === "register") {
    return (
      <div className="space-y-6">
        <PageTitle title={EMAIL_REGISTRATION_TEXT.title} />
        <Alert tone="danger" title="リンクが無効か、有効期限が切れています">
          {EMAIL_REGISTRATION_TEXT.invalid}
        </Alert>
        <ButtonLink href={PATHS.email} variant="secondary">
          {EMAIL_REGISTRATION_TEXT.title}へ
        </ButtonLink>
      </div>
    );
  }
  if (status === "invalid") {
    return (
      <div className="space-y-6">
        <PageTitle title="メールアドレスの変更" />
        <Alert tone="danger" title="リンクが無効か、有効期限が切れています">
          メールアドレスは変わっていません。設定から、もう一度お試しください。
        </Alert>
        <ButtonLink href={PATHS.settings} variant="secondary">
          設定へ
        </ButtonLink>
      </div>
    );
  }
  if (status === "pending") {
    return (
      <div className="space-y-6">
        <PageTitle title="メールアドレスの変更" />
        <Alert tone="info" title="確認を受け付けました">
          もう一方のメールアドレスに届いたメールのボタンも押してください。
        </Alert>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageTitle title="メールアドレスの変更" />
      <Alert tone="ok" title="メールアドレスを変更しました">
        これからは、新しいメールアドレスに届きます。
      </Alert>
      <p className="text-sm text-muted">アプリをお使いの方は、アプリに戻ってください。</p>
      <ButtonLink href={PATHS.settings} variant="secondary">
        設定へ
      </ButtonLink>
    </div>
  );
}

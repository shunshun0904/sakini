import type { Metadata } from "next";
import { PATHS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "メールアドレスの変更" };

/**
 * メールアドレスの変更の確認のリンクを開いたあと（設計判断 82）。ログインしていなくても開ける。
 * アプリの人もメールのリンクからここに来るので、アプリに戻るよう案内する
 */
export default async function EmailChangedPage(props: PageProps<"/email-changed">) {
  const { status } = await props.searchParams;

  if (status === "invalid") {
    return (
      <div className="space-y-6">
        <PageTitle title="メールアドレスの変更" />
        <Alert tone="danger" title="リンクが無効か、有効期限が切れています">
          メールアドレスは変わっていません。お手数ですが、設定から、もう一度確認のメールを送ってください。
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
          もう一方のメールアドレスに届いたメールのボタンも押すと、変更が完了します。
        </Alert>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageTitle title="メールアドレスの変更" />
      <Alert tone="ok" title="メールアドレスを変更しました">
        これからのログインとお知らせは、新しいメールアドレスに届きます。前のメールアドレスには、変わったことのお知らせを送りました。
      </Alert>
      <p className="text-sm text-muted">
        アプリをお使いの方は、アプリに戻ってください（設定を開き直すと、新しいメールアドレスが出ます）。
      </p>
      <ButtonLink href={PATHS.settings} variant="secondary">
        設定へ
      </ButtonLink>
    </div>
  );
}

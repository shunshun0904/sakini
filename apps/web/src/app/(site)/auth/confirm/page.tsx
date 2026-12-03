import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LOGIN_LINK_TEXT } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { invalidEmailLinkPath, parseEmailLink } from "@/lib/email-link";
import { ConfirmLink } from "./confirm-link";

export const metadata: Metadata = {
  title: "メールの確認",
  // リンクのトークンが URL に入る。検索に載せない
  robots: { index: false, follow: false },
};

/**
 * メールのリンク（ログインと、メールアドレスの変更の確認）を開いた画面（設計判断 183）。
 * 開いただけでは確かめず、ボタンを押すと、このブラウザから Supabase へ確かめる（lib/email-link.ts）。
 * ログインしていなくても開ける（アプリの人も、メールのリンクからブラウザで開く）
 */
export default async function ConfirmPage(props: PageProps<"/auth/confirm">) {
  const searchParams = await props.searchParams;
  const link = parseEmailLink(searchParams);
  if (!link) {
    redirect(
      invalidEmailLinkPath(typeof searchParams.type === "string" ? searchParams.type : null),
    );
  }

  const emailChange = link.type === "email_change";
  return (
    <div>
      <PageTitle
        title={emailChange ? LOGIN_LINK_TEXT.emailChangeTitle : LOGIN_LINK_TEXT.loginTitle}
        lead={emailChange ? LOGIN_LINK_TEXT.emailChangeLead : LOGIN_LINK_TEXT.loginLead}
      />
      <ConfirmLink link={link} />
    </div>
  );
}

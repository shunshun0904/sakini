import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LOGIN_LINK_TEXT } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import {
  invalidEmailLinkPath,
  isRegistrationLink,
  parseEmailLink,
  type EmailLink,
} from "@/lib/email-link";
import { ConfirmLink } from "./confirm-link";

export const metadata: Metadata = {
  title: "メールの確認",
  // リンクのトークンが URL に入る。検索に載せない
  robots: { index: false, follow: false },
};

/**
 * メールのリンク（ログインと、メールアドレスの変更・登録の確認）を開いた画面（設計判断 183・211）。
 * 開いただけでは確かめず、ボタンを押すと、このブラウザから Supabase へ確かめる（lib/email-link.ts）。
 * ログインしていなくても開ける（アプリの人も、メールのリンクからブラウザで開く）
 */
export default async function ConfirmPage(props: PageProps<"/auth/confirm">) {
  const searchParams = await props.searchParams;
  const link = parseEmailLink(searchParams);
  if (!link) {
    const type = typeof searchParams.type === "string" ? searchParams.type : null;
    redirect(invalidEmailLinkPath(type, isRegistrationLink(type, searchParams)));
  }

  const text = confirmTextOf(link);
  return (
    <div>
      <PageTitle title={text.title} lead={text.lead} />
      <ConfirmLink link={link} button={text.button} />
    </div>
  );
}

/** リンクの種類ごとの見出し・説明・ボタン */
function confirmTextOf(link: EmailLink): { title: string; lead: string; button: string } {
  if (link.registration) {
    return {
      title: LOGIN_LINK_TEXT.emailRegisterTitle,
      lead: LOGIN_LINK_TEXT.emailRegisterLead,
      button: LOGIN_LINK_TEXT.emailRegisterButton,
    };
  }
  if (link.type === "email_change") {
    return {
      title: LOGIN_LINK_TEXT.emailChangeTitle,
      lead: LOGIN_LINK_TEXT.emailChangeLead,
      button: LOGIN_LINK_TEXT.emailChangeButton,
    };
  }
  return {
    title: LOGIN_LINK_TEXT.loginTitle,
    lead: LOGIN_LINK_TEXT.loginLead,
    button: LOGIN_LINK_TEXT.loginButton,
  };
}

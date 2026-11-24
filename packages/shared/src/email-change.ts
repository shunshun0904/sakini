import { z } from "zod";

/**
 * メールアドレスの変更（設計判断 82。Web とアプリで共通）。
 * 設定から新しいメールアドレスを入れると、そのアドレスに確認のメールが届き、ボタンを押すと変わる。
 * 変わったら、前のメールアドレスにお知らせが届く（Supabase の Auth が送る）
 */
export const emailChangeRequestSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "メールアドレスの形式が正しくありません" })),
});

export type EmailChangeRequest = z.infer<typeof emailChangeRequestSchema>;

export const EMAIL_CHANGE_TEXT = {
  title: "メールアドレスの変更",
  help: "新しいメールアドレスに確認のメールを送ります。メールのボタンを押すと変更が完了し、これからのログインとお知らせは新しいメールアドレスに届きます。",
  label: "新しいメールアドレス",
  submit: "確認のメールを送る",
  same: "今のメールアドレスと同じです。",
  sent: (email: string) =>
    `${email} に確認のメールを送りました。メールのボタンを押すと、変更が完了します（有効期限は1時間）。`,
  pending: (email: string) =>
    `${email} への変更の確認を待っています。届いたメールのボタンを押すと、変更が完了します。届かないときや1時間を過ぎたときは、もう一度送ってください。`,
  /** ログインの画面：メールアドレスを使えなくなった人（設定を開けない）はお問い合わせへ */
  lost: "登録したメールアドレスを使えなくなったときは、お問い合わせ（種類：登録・ログイン・退会）からご連絡ください。運営がご本人と確かめてから変更します。",
} as const;

/**
 * 確認のメールを送れなかったときの文言。
 * ほかの人が使っているメールアドレスかどうかは伝えない（そのアドレスの人が Sakini を使っていると分からないようにする）
 */
export function emailChangeErrorText(error: {
  code?: string | null;
  status?: number | null;
}): string {
  if (error.code === "over_email_send_rate_limit" || error.status === 429) {
    return "確認のメールを送る回数が多すぎます。しばらくしてから、もう一度お試しください。";
  }
  if (
    error.code === "email_exists" ||
    error.code === "email_address_invalid" ||
    error.code === "email_address_not_authorized" ||
    error.code === "validation_failed"
  ) {
    return "このメールアドレスには変更できません。別のメールアドレスをお試しください。";
  }
  return "確認のメールを送れませんでした。通信状態を確認して、もう一度お試しください。";
}

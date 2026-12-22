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
  /** 15分以内にログインしていない人（DB の has_recent_login。設計判断 238） */
  relogin:
    "安全のため、メールアドレスの変更の前に、ログインし直してください。ログインしてから15分以内に、設定からもう一度お試しください。",
  reloginSubmit: "ログアウトして、ログインし直す",
  sent: (email: string) =>
    `${email} に確認のメールを送りました。メールのボタンを押すと、変更が完了します（有効期限は1時間）。`,
  pending: (email: string) =>
    `${email} への変更の確認を待っています。届いたメールのボタンを押すと、変更が完了します。届かないときや1時間を過ぎたときは、もう一度送ってください。`,
  /** ログインの画面：メールアドレスを使えなくなった人（設定を開けない）はお問い合わせへ */
  lost: "登録したメールアドレスを使えなくなったときは、お問い合わせ（種類：登録・ログイン・退会）からご連絡ください。運営がご本人と確かめてから変更します。",
} as const;

/**
 * メールアドレスの登録（設計判断 211。Web とアプリで共通）。
 * LINE・X など、メールアドレスを受け取れないログインで入った人に、手続きの前に登録してもらう。
 * 仕組みはメールアドレスの変更と同じ（Supabase の Auth。確認のメールのボタンを押すと登録が済む）。
 * 登録したメールアドレスには、お知らせが届き、ログインにも使える
 */
export const EMAIL_REGISTRATION_TEXT = {
  title: "メールアドレスの登録",
  lead: "Sakini からのお知らせ（AIマッチングの結果・メッセージ・規約の改定など）は、メールでお送りします。続けるには、メールアドレスを登録してください。登録したメールアドレスでも、ログインできるようになります。",
  label: "メールアドレス",
  help: "入力したメールアドレスに確認のメールを送ります。メールのボタンを押すと、登録が完了します。",
  submit: "確認のメールを送る",
  sent: (email: string) =>
    `${email} に確認のメールを送りました。メールのボタンを押すと、登録が完了します（有効期限は1時間）。`,
  pending: (email: string) =>
    `${email} の確認を待っています。届いたメールのボタンを押すと、登録が完了します。届かないときや1時間を過ぎたときは、もう一度送ってください。`,
  /** アプリ：メールのボタンをブラウザで押したあと、アプリで登録が済んだかを読み直す */
  check: "登録を確かめる",
  /** アプリ：読み直しても、まだ登録が済んでいない */
  notYet: "まだ登録が済んでいません。届いたメールのボタンを押してから、もう一度お試しください。",
  signOut: "ログアウトする",
  /** 登録をやめたい人（退会）。設定から退会できる */
  leave: "登録をやめるときは、設定から退会できます。",
  /** 確認のメールのボタンを押したあと（Web の /email-changed?status=registered） */
  done: "メールアドレスを登録しました",
  doneBody:
    "これからのお知らせは、このメールアドレスに届きます。このメールアドレスでも、ログインできます。",
  /** アプリの人も、メールのリンクからブラウザで開く */
  doneApp:
    "アプリをお使いの方は、アプリに戻ってください。先へ進まないときは、アプリの「登録を確かめる」を押してください。",
  continue: "登録の続きへ",
  /** リンクが無効・期限切れ */
  invalid:
    "メールアドレスは登録されていません。お手数ですが、ログインして、もう一度確認のメールを送ってください。",
} as const;

const EMAIL_SEND_RATE_LIMITED =
  "確認のメールを送る回数が多すぎます。しばらくしてから、もう一度お試しください。";
const EMAIL_SEND_FAILED =
  "確認のメールを送れませんでした。通信状態を確認して、もう一度お試しください。";

/** Supabase の Auth に、そのメールアドレスを断られた（ほかの人が使っている・形が違う・送れない宛先） */
function isRejectedEmail(code: string | null | undefined): boolean {
  return (
    code === "email_exists" ||
    code === "email_address_invalid" ||
    code === "email_address_not_authorized" ||
    code === "validation_failed"
  );
}

type AuthErrorLike = { code?: string | null; status?: number | null };

/**
 * 確認のメールを送れなかったときの文言。
 * ほかの人が使っているメールアドレスかどうかは伝えない（そのアドレスの人が Sakini を使っていると分からないようにする）
 */
export function emailChangeErrorText(error: AuthErrorLike): string {
  if (error.code === "over_email_send_rate_limit" || error.status === 429) {
    return EMAIL_SEND_RATE_LIMITED;
  }
  if (isRejectedEmail(error.code)) {
    return "このメールアドレスには変更できません。別のメールアドレスをお試しください。";
  }
  return EMAIL_SEND_FAILED;
}

/**
 * メールアドレスの登録（設計判断 211）で、確認のメールを送れなかったときの文言。
 * 変更と同じく、ほかの人が使っているかは伝えない。前にメールアドレスで登録した人が、別のログイン方法で
 * 入ってしまったときのために、そのメールアドレスでログインし直す道を案内する（使われていなくても同じ文言）
 */
export function emailRegistrationErrorText(error: AuthErrorLike): string {
  if (error.code === "over_email_send_rate_limit" || error.status === 429) {
    return EMAIL_SEND_RATE_LIMITED;
  }
  if (isRejectedEmail(error.code)) {
    return "このメールアドレスでは登録できません。すでに Sakini をお使いのメールアドレスなら、ログアウトして、そのメールアドレスでログインしてください。";
  }
  return EMAIL_SEND_FAILED;
}

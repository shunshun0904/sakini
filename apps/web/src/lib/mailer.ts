import "server-only";
import * as Sentry from "@sentry/nextjs";
import nodemailer, { type Transporter } from "nodemailer";
import { serverEnv } from "@/lib/server-env";

/**
 * メール配信。MAIL_TRANSPORT=smtp なら MAIL_SMTP_URL の SMTP サーバーへ送り、
 * それ以外はログに出すだけ（開発用）。本番は Amazon SES の SMTP（設計判断 60）。
 * SMTP なので、ほかの配信サービスにも差し替えられる。
 */

export type Mail = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
};

let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  transporter ??= nodemailer.createTransport(serverEnv.mailSmtpUrl);
  return transporter;
}

export async function sendMail(mail: Mail): Promise<void> {
  if (serverEnv.mailTransport === "console") {
    console.info(`[mail] to=${mail.to} subject=${mail.subject}\n${mail.text}`);
    return;
  }
  await getTransporter().sendMail({
    from: serverEnv.mailFrom,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
    signal: AbortSignal.timeout(15_000),
  });
}

/** 通知メールの送信失敗で本処理を失敗させたくないときに使う */
export async function sendMailSafely(mail: Mail): Promise<boolean> {
  try {
    await sendMail(mail);
    return true;
  } catch (error) {
    console.error("[mail] failed to send", { to: mail.to, subject: mail.subject, error });
    // 宛先は送らない（件名だけを付ける）
    Sentry.captureException(error, { tags: { area: "mail" }, extra: { subject: mail.subject } });
    return false;
  }
}

import "server-only";

/**
 * サーバー側だけで使う環境変数（秘密情報を含む）。クライアントから import するとビルドが失敗する。
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`環境変数 ${name} が設定されていません（apps/web/.env.example を参照）`);
  }
  return value;
}

export const serverEnv = {
  get supabaseSecretKey(): string {
    return required("SUPABASE_SECRET_KEY");
  },
  get workerUrl(): string {
    return required("WORKER_URL").replace(/\/$/, "");
  },
  get workerSharedSecret(): string {
    return required("WORKER_SHARED_SECRET");
  },
  get mailTransport(): "console" | "smtp" {
    return process.env.MAIL_TRANSPORT === "smtp" ? "smtp" : "console";
  },
  get mailSmtpUrl(): string {
    return required("MAIL_SMTP_URL");
  },
  get mailFrom(): string {
    return process.env.MAIL_FROM ?? "サキニ <no-reply@sakini.local>";
  },
  get mailOperatorTo(): string {
    return required("MAIL_OPERATOR_TO");
  },
};

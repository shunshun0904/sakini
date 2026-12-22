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
    return process.env.MAIL_FROM ?? "Sakini <no-reply@sakini.local>";
  },
  get mailOperatorTo(): string {
    return required("MAIL_OPERATOR_TO");
  },
  /** 決済（Stripe）。未設定のあいだは、有料会員の申し込みは「準備中」になる */
  get stripeSecretKey(): string {
    return process.env.STRIPE_SECRET_KEY ?? "";
  },
  get stripeWebhookSecret(): string {
    return process.env.STRIPE_WEBHOOK_SECRET ?? "";
  },
  /** 有料会員（月額）の Price の ID（Stripe のダッシュボードで作る） */
  get stripePriceId(): string {
    return process.env.STRIPE_PRICE_ID ?? "";
  },
  /**
   * 3・6・12か月のプランの Price の ID（設計判断 131）。空のプランは、申し込みの画面に出さない
   */
  get stripeLongPlanPriceIds(): Record<3 | 6 | 12, string> {
    return {
      3: process.env.STRIPE_PRICE_ID_3_MONTHS?.trim() ?? "",
      6: process.env.STRIPE_PRICE_ID_6_MONTHS?.trim() ?? "",
      12: process.env.STRIPE_PRICE_ID_12_MONTHS?.trim() ?? "",
    };
  },
  /**
   * Google Play の課金（設計判断 106）。アプリのパッケージ名・定期購入の商品の ID・Google Play の API を使う
   * サービスアカウントの鍵（JSON）。どれかが空のあいだは、アプリでの申し込みは「準備中」になる
   */
  get googlePlayPackageName(): string {
    return process.env.GOOGLE_PLAY_PACKAGE_NAME?.trim() ?? "";
  },
  get googlePlayProductId(): string {
    return process.env.GOOGLE_PLAY_PRODUCT_ID?.trim() ?? "";
  },
  get googlePlayServiceAccountJson(): string {
    return process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON ?? "";
  },
  /**
   * アプリのプッシュ通知（設計判断 102・178）。true のときだけ、送ったメッセージをお相手の端末へすぐ知らせる
   * （ワーカーの PUSH_ENABLED と同じ値にする）
   */
  get pushEnabled(): boolean {
    return process.env.PUSH_ENABLED?.trim().toLowerCase() === "true";
  },
  /** Expo のプッシュ通知の安全の設定を強めたときだけ使う（ワーカーと同じ値。ないときは付けない） */
  get expoAccessToken(): string {
    return process.env.EXPO_ACCESS_TOKEN?.trim() ?? "";
  },
  /**
   * iPhone への通知（Web のプッシュ通知。設計判断 252）に署名する秘密鍵（P-256。32バイトの base64url）。
   * ワーカーと同じ値にする。空のあいだは、画面に出さず、何も送らない
   */
  get vapidPrivateKey(): string {
    return process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  },
};

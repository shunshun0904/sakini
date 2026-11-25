import "server-only";
import { JWT } from "google-auth-library";
import { serverEnv } from "@/lib/server-env";

/**
 * Google Play の課金（設計判断 106）。Google Play Developer API（androidpublisher v3）で、アプリの定期購入を
 * 確かめ（purchases.subscriptionsv2.get）、承認し（purchases.subscriptions.acknowledge）、退会のときは次の支払いを
 * 止める（purchases.subscriptionsv2.cancel）。送り先と形は、Google の公式クライアントに入っている API の定義
 * （androidpublisher v3。2026-10-26 版）で確かめた。
 * サービスアカウントの鍵（JSON）で認証する。設定がそろわないあいだは null（申し込みは「準備中」）
 */

export const ANDROID_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

/** purchases.subscriptionsv2.get の結果（SubscriptionPurchaseV2）。使うところだけ型を書く */
export type GooglePlaySubscription = {
  subscriptionState?: string;
  acknowledgementState?: string;
  linkedPurchaseToken?: string;
  lineItems?: { productId?: string; expiryTime?: string }[];
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  [key: string]: unknown;
};

export class GooglePlayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GooglePlayError";
  }
}

type AccessTokenSource = { getAccessToken(): Promise<{ token?: string | null }> };

export class GooglePlayClient {
  constructor(
    readonly packageName: string,
    readonly productId: string,
    private readonly auth: AccessTokenSource,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(path: string, body?: unknown): Promise<Response> {
    const { token } = await this.auth.getAccessToken();
    if (!token) throw new GooglePlayError("could not get an access token", 0);
    return this.fetchImpl(`${API_BASE}/${encodeURIComponent(this.packageName)}/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
  }

  /** 定期購入の今の状態。購入トークンが正しくない・見つからないときは null */
  async getSubscription(purchaseToken: string): Promise<GooglePlaySubscription | null> {
    const response = await this.call(
      `purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`,
    );
    if ([400, 404, 410].includes(response.status)) return null;
    if (!response.ok) {
      throw new GooglePlayError("purchases.subscriptionsv2.get failed", response.status);
    }
    return (await response.json()) as GooglePlaySubscription;
  }

  /** 購入を承認する（3日以内に承認しないと、Google Play が返金して取り消す） */
  async acknowledge(purchaseToken: string): Promise<void> {
    const response = await this.call(
      `purchases/subscriptions/${encodeURIComponent(this.productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
      {},
    );
    if (!response.ok) {
      throw new GooglePlayError("purchases.subscriptions.acknowledge failed", response.status);
    }
  }

  /**
   * 次の支払いを止める（退会のとき。返金はしない）。購入がもう見つからないときは何もしない
   */
  async cancel(purchaseToken: string): Promise<void> {
    const response = await this.call(
      `purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}:cancel`,
      { cancellationContext: { cancellationType: "DEVELOPER_REQUESTED_STOP_PAYMENTS" } },
    );
    if ([404, 410].includes(response.status)) return;
    if (!response.ok) {
      throw new GooglePlayError("purchases.subscriptionsv2.cancel failed", response.status);
    }
  }
}

/** サービスアカウントの鍵（JSON）から、API を呼ぶための認証を作る。形が違えば null */
export function serviceAccountAuth(json: string): JWT | null {
  try {
    const key = JSON.parse(json) as { client_email?: unknown; private_key?: unknown };
    if (typeof key.client_email !== "string" || typeof key.private_key !== "string") return null;
    return new JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: [ANDROID_PUBLISHER_SCOPE],
    });
  } catch {
    return null;
  }
}

let client: GooglePlayClient | null | undefined;

export function getGooglePlay(): GooglePlayClient | null {
  if (client !== undefined) return client;
  const packageName = serverEnv.googlePlayPackageName;
  const productId = serverEnv.googlePlayProductId;
  const json = serverEnv.googlePlayServiceAccountJson;
  const auth = packageName && productId && json ? serviceAccountAuth(json) : null;
  if (json && !auth) console.error("[google-play] GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not valid");
  client = auth ? new GooglePlayClient(packageName, productId, auth) : null;
  return client;
}

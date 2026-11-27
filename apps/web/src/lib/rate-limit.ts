import "server-only";
import { HttpError } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * 回数制限（設計書「非機能要件：不正利用の防止」）。DB の consume_rate_limit で数えるため、
 * サーバーが複数台でも共有される。
 */
export const RATE_LIMITS = {
  contact: { limit: 5, windowSeconds: 60 * 60 },
  ageVerification: { limit: 5, windowSeconds: 60 * 60 },
  agentGenerate: { limit: 10, windowSeconds: 60 * 60 },
  agentPreview: { limit: 20, windowSeconds: 60 * 60 },
  questionnaire: { limit: 120, windowSeconds: 60 * 60 },
  // 質問票の途中で出す、条件に合う人数（段の切り替えのたび。設計判断 136）
  matchingCount: { limit: 60, windowSeconds: 60 * 60 },
  report: { limit: 10, windowSeconds: 60 * 60 },
  aiReport: { limit: 10, windowSeconds: 60 * 60 },
  // β版の声（ホームのご意見と、本マッチングのあとの一言。設計判断 94）
  feedback: { limit: 20, windowSeconds: 60 * 60 },
  block: { limit: 30, windowSeconds: 60 * 60 },
  endMatch: { limit: 30, windowSeconds: 60 * 60 },
  proposalRespond: { limit: 60, windowSeconds: 60 * 60 },
  // 設計判断 67：これまで制限がなかった API（ふつうの使い方では届かない回数にする）
  consent: { limit: 20, windowSeconds: 60 * 60 },
  area: { limit: 20, windowSeconds: 60 * 60 },
  settings: { limit: 120, windowSeconds: 60 * 60 },
  // さがす（設計判断 122）：一覧（絞り込み・ページ送り・選んだお相手の一覧を含む）と、お相手を選ぶ
  // （1日に選べる人数は DB が数える。ここでは押し続けるのを止める）
  discover: { limit: 300, windowSeconds: 60 * 60 },
  pick: { limit: 30, windowSeconds: 60 * 60 },
  // ログインボーナス（設計判断 123）：ホームとさがすを開くたびに呼ぶ。付くのは1日1回（DB が決める）
  discoverBonus: { limit: 120, windowSeconds: 60 * 60 },
  // 位置情報の更新（画面を開いたときに12時間ごと。手で更新する分も見て、1日30回まで。設計判断 118）
  location: { limit: 30, windowSeconds: 24 * 60 * 60 },
  accountDelete: { limit: 5, windowSeconds: 60 * 60 },
  // 退会の手前の画面で選ばれたものを数える（設計判断 125。ふつうは1時間に数回まで）
  withdrawalChoice: { limit: 10, windowSeconds: 60 * 60 },
  // アプリの起動ごとに送る端末の識別子（設計判断 100）
  deviceReport: { limit: 60, windowSeconds: 60 * 60 },
  // アプリのプッシュ通知の宛先の登録・削除（起動とログアウトのたび。設計判断 102）
  pushToken: { limit: 60, windowSeconds: 60 * 60 },
  // Stripe の申し込み・管理の画面を作る（Stripe の API を呼ぶ）
  billingCheckout: { limit: 10, windowSeconds: 60 * 60 },
  googlePlayPurchase: { limit: 30, windowSeconds: 60 * 60 },
  billingPortal: { limit: 20, windowSeconds: 60 * 60 },
} as const;

export async function enforceRateLimit(
  name: keyof typeof RATE_LIMITS,
  subject: string,
): Promise<void> {
  const { limit, windowSeconds } = RATE_LIMITS[name];
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("consume_rate_limit", {
    p_key: `${name}:${subject}`,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rate-limit] failed", error);
    throw new HttpError("internal_error");
  }
  if (data === false) throw new HttpError("rate_limited");
}

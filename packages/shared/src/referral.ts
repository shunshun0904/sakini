import { MEMBERSHIP_PRICE_LABEL, messagingIsFree } from "./billing";
import type { Gender } from "./constants/labels";
import { MINOR_PROHIBITED_NOTICE } from "./constants/legal";
import type { ServicePhase } from "./phase";

/**
 * 友だち紹介（Web と Expo で共通）。
 * 招待された人の年齢確認が済むと成立し、紹介した人と招待された人の両方に特典を出す。
 * 特典はどちらもサービス自体の値引き・増量の形にする（景品表示法の景品類に当たらないようにするため）。
 * DB 側の数字（60日、月5人）は supabase/migrations/20261203100000_referral_ai_bonus_double.sql と
 * 20261123190000_referrals.sql と合わせる。
 */

/** 紹介した人が特典を受け取れるのは、1か月（日本時間）に何人分まで */
export const REFERRAL_MONTHLY_LIMIT = 5;
/** 女性の特典：毎晩の自動のAIマッチングが2倍になる日数（設計判断 164。DB の grant_referral_reward()・set_service_phase() と合わせる） */
export const REFERRAL_AI_BONUS_DAYS = 60;
/** 女性の特典：毎晩の自動のAIマッチングを何倍にするか（ワーカーの batch.py の REFERRAL_AI_BONUS_MULTIPLIER と合わせる） */
export const REFERRAL_AI_BONUS_MULTIPLIER = 2;
/** 毎晩の自動のAIマッチングの、一晩の人数（DB の plan_limits.daily_sessions。設計判断 197。特典の説明に使う） */
export const NIGHTLY_AI_SESSIONS = 2;
/** 女性以外の特典：有料会員が無料になる日数（申し込み時の無料期間として使う） */
export const REFERRAL_FREE_MONTH_DAYS = 30;
/** 招待リンクを開いたときに、招待コードを覚えておく Cookie */
export const REFERRAL_COOKIE = "sakini_invite";

/** 招待コードを「ABCD2345」の形にそろえる（空白・ハイフンを除き、大文字にする）。形が違えば null */
export function normalizeReferralCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z0-9]{8}$/.test(code) ? code : null;
}

/** 招待リンクのパス */
export function referralPath(code: string): string {
  return `/invite/${code}`;
}

/** 招待コードを使った結果（DB 関数 claim_referral の戻り値） */
export type ReferralClaimResult =
  "claimed" | "already" | "invalid" | "self" | "too_late" | "unavailable";

export type ReferralRewardKind = "free_month" | "ai_bonus";

/** 性別ごとの特典の種類（女性は無料なので、毎晩の自動のAIマッチングを増やす） */
export function referralRewardKind(gender: Gender | null | undefined): ReferralRewardKind {
  return messagingIsFree(gender) ? "ai_bonus" : "free_month";
}

/** 特典の説明（招待リンクの画面、マイページ、料金プランで使う） */
export const REFERRAL_BENEFITS: Record<ReferralRewardKind, { title: string; body: string }> = {
  free_month: {
    title: "有料会員が1か月無料",
    body: `男性・その他の方は、有料会員（${MEMBERSHIP_PRICE_LABEL}）が1か月無料になります。有料会員中なら次の請求から1か月分を値引きし、まだなら申し込むときの1か月目が無料になります。`,
  },
  ai_bonus: {
    title: `${REFERRAL_AI_BONUS_DAYS}日間、毎晩のAIマッチングが${REFERRAL_AI_BONUS_MULTIPLIER}倍`,
    body: `女性は、${REFERRAL_AI_BONUS_DAYS}日間、毎晩の自動のAIマッチングが${REFERRAL_AI_BONUS_MULTIPLIER}倍（一晩に${NIGHTLY_AI_SESSIONS}人→${NIGHTLY_AI_SESSIONS * REFERRAL_AI_BONUS_MULTIPLIER}人）になります。AIどうしが話すお相手が増えます。`,
  },
};

/**
 * 段階による特典の補足（正式公開の後は null）。
 *   1か月無料：β版までは全員が無料なので、正式公開の後の申し込みで使う
 *   AIの会話：事前登録の間はAIマッチングがないので、β版の公開の日から数える（DB の set_service_phase() が数え直す）
 */
export function referralPhaseNote(kind: ReferralRewardKind, phase: ServicePhase): string | null {
  if (phase === "live") return null;
  if (kind === "free_month") {
    return "β版の期間中は、メッセージを含めてすべて無料です。1か月無料は、正式公開の後に有料会員を申し込むときに使えます。";
  }
  return phase === "prelaunch"
    ? "事前登録の間に受け取った特典は、β版の公開の日から数えます。"
    : null;
}

/**
 * 事前登録の間に、招待を勧める一言（設計判断 143・145）。毎晩の AIマッチングは「お相手の居住地」を
 * 互いに見るので、近くに登録した人が多いほど、お相手の候補が増える
 */
export const PRELAUNCH_INVITE_LEAD =
  "登録した人が多いほど、お相手の候補が増えます。友だちを招待して、一緒に始めませんか？";

/**
 * 招待リンクを送るときの文（紹介した人にも特典があることを書く。ステルスマーケティングにならないように）。
 * 宣伝に当たるので、18歳未満は利用できないことも書く（出会い系サイト規制法 第10条）
 */
export function referralShareText(url: string): string {
  return `AIどうしが先に話す次世代マッチングアプリ「Sakini」に招待します。このリンクから登録すると特典があります（紹介した私にも特典があります）。${MINOR_PROHIBITED_NOTICE}。\n${url}`;
}

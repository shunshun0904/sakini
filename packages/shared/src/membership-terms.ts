import { MEMBERSHIP_PRICE_LABEL, formatYen, MEMBERSHIP_MONTHLY_YEN } from "./billing";

/**
 * 有料会員の申し込みの最終確認画面に出す事項（特定商取引法 第12条の6。設計判断 110）。
 * 申し込みの直前に、内容（分量）・料金・支払いの方法と時期・使える時期・解約（解除）・取り消しと返金（撤回）を出す。
 * 支払いの画面（Stripe・Google Play）に移る前の確認の画面が、法律の「最終確認画面」に当たる。
 * Web（Stripe）とアプリ（Google Play）で同じ決まりを使い、特定商取引法に基づく表記ともそろえる。
 * 文言は弁護士の確認（Notion #19・#32）で直す
 */
export type MembershipChannel = "stripe" | "google_play";

export type MembershipTermItem = { label: string; body: string };

/** 申し込みの直前の画面の見出しと、申し込みのボタン */
export const MEMBERSHIP_CONFIRM_TEXT = {
  title: "お申し込み内容の確認",
  lead: "有料会員のお申し込みの前に、次の内容をご確認ください。",
  stripeButton: "この内容で申し込む（カードの入力へ）",
  stripeNote:
    "次の画面（決済サービス Stripe）でカードの情報を入れて支払いを確定すると、お申し込みが完了します。",
  googlePlayButton: "この内容で申し込む（Google Play の購入へ）",
  googlePlayNote: "次に出る Google Play の画面で購入を確定すると、お申し込みが完了します。",
} as const;

/** Stripe の支払いの画面の、確定のボタンのそばに出す文（1,200字まで） */
export const STRIPE_CHECKOUT_NOTE = `1か月ごとに自動で更新され、解約するまで毎月 ${formatYen(MEMBERSHIP_MONTHLY_YEN)}（税込）をお支払いいただきます（友だち紹介の無料の期間があるときは、その後から）。解約は Sakini のマイページの「お支払い・解約の管理」から、いつでもできます。`;

/**
 * 最終確認画面に出す事項。
 * price：Google Play では、ストアに出ている料金（例：￥2,980。日本の Google Play の料金は税込み）。
 * freeDays：Stripe で、友だち紹介の「1か月無料」による無料の期間（日）。
 */
export function membershipTermItems(
  channel: MembershipChannel,
  options: { price?: string; freeDays?: number } = {},
): MembershipTermItem[] {
  const stripe = channel === "stripe";
  const price = options.price ? `月額 ${options.price}（税込）` : MEMBERSHIP_PRICE_LABEL;
  const freeDays = stripe ? Math.max(0, Math.trunc(options.freeDays ?? 0)) : 0;
  const free = freeDays > 0;

  return [
    {
      label: "内容",
      body: "Sakini の有料会員（1か月ごとの自動更新）。本マッチングになったお相手とのメッセージを、読む・送ることができます。",
    },
    {
      label: "料金",
      body:
        `${price}。解約するまで、1か月ごとにかかります。` +
        (free ? `友だち紹介の特典で、最初の${freeDays}日間は無料です。` : ""),
    },
    {
      label: "支払方法",
      body: stripe
        ? "クレジットカード（決済サービス Stripe を利用します）"
        : "Google Play（Google アカウントに登録したお支払い方法）",
    },
    {
      label: "支払時期",
      body: free
        ? `無料の期間（${freeDays}日間）が終わる日に初回分を、以後は1か月ごとの更新日に自動でお支払いいただきます。`
        : stripe
          ? "お申し込みのときに初回分を、以後は1か月ごとの更新日に自動でお支払いいただきます。"
          : "お申し込みのときに初回分を、以後は1か月ごとの更新日に、Google Play から自動でお支払いいただきます。",
    },
    {
      label: "使える時期",
      body: "お申し込みの手続きが終わりしだい、すぐにご利用いただけます。",
    },
    {
      label: "解約",
      body:
        (stripe
          ? "マイページの「お支払い・解約の管理」から、いつでも解約できます。"
          : "Google Play の「定期購入」から、いつでも解約できます。") +
        "次の更新日より前に解約すると、次のお支払いはありません。" +
        `解約した後も、お支払い済みの期間${free ? "（無料の期間を含む）" : ""}の終わりまでご利用いただけます。` +
        "退会したときも、次のお支払いはありません。",
    },
    {
      label: "取り消し・返金",
      body:
        "お申し込みの後の取り消しと、お支払い後の返金はお受けしていません（法令で認められる場合を除きます）。" +
        (stripe
          ? ""
          : "Google Play で購入してから48時間以内は、Google Play に払い戻しを申し出られることがあります（Google Play の決まりによります）。"),
    },
  ];
}

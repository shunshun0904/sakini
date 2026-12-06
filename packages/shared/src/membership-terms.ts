import {
  MEMBERSHIP_MONTHLY_YEN,
  MEMBERSHIP_PLANS,
  MEMBERSHIP_REFUND_FEE_YEN,
  formatYen,
  membershipPlan,
  membershipPlanPriceLabel,
  type MembershipPlanMonths,
} from "./billing";

/**
 * 有料会員の申し込みの最終確認画面に出す事項（特定商取引法 第12条の6。設計判断 110）。
 * 申し込みの直前に、内容（分量）・料金・支払いの方法と時期・使える時期・解約（解除）・取り消しと返金（撤回）を出す。
 * 支払いの画面（Stripe・Google Play）に移る前の確認の画面が、法律の「最終確認画面」に当たる。
 * Web（Stripe）とアプリ（Google Play）で同じ決まりを使い、特定商取引法に基づく表記ともそろえる。
 * プランは月額と3・6・12か月（設計判断 131）。選んだプランの期間・総額・更新の間隔を出す。
 * 文言は弁護士の確認（Notion #19・#32）で直す
 */
export type MembershipChannel = "stripe" | "google_play";

export type MembershipTermItem = { label: string; body: string };

/**
 * 申し込みの直前の画面の見出しと、申し込みのボタン。
 * 見出しは、最後の確認の画面だと分かるものにする（消費者庁のガイドラインは「注文内容の最終確認」のような表題を望ましいとする。設計判断 209）
 */
export const MEMBERSHIP_CONFIRM_TEXT = {
  title: "お申し込み内容の最終確認",
  lead: "有料会員のお申し込みの前に、次の内容をご確認ください。",
  planLegend: "プランを選んでください",
  stripeButton: "この内容で申し込む（カードの入力へ）",
  stripeNote:
    "次の画面（決済サービス Stripe）でカードの情報を入れて支払いを確定すると、お申し込みが完了します。",
  googlePlayButton: "この内容で申し込む（Google Play の購入へ）",
  googlePlayNote: "次に出る Google Play の画面で購入を確定すると、お申し込みが完了します。",
} as const;

/** 3・6・12か月のプランを期間の途中で退会したときの返金の式（規約・特定商取引法に基づく表記・最終確認画面で同じ文） */
export const MEMBERSHIP_REFUND_FORMULA = `お支払いの額 − ${formatYen(MEMBERSHIP_MONTHLY_YEN)} × ご利用の月数（1か月に満たない日は1か月と数えます）− 事務手数料 ${formatYen(MEMBERSHIP_REFUND_FEE_YEN)}`;

/** 3・6・12か月のプランの更新の前のお知らせ（設計判断 133） */
export const MEMBERSHIP_RENEWAL_NOTICE =
  "3・6・12か月のプランは、更新日の7日前にメールでお知らせします。";

/** 3・6・12か月のプランの返金の決まり（月額のプランは返金しない） */
export const MEMBERSHIP_REFUND_RULE = `3・6・12か月のプランの期間の途中で退会したときは、ご請求により、次の額を返金します：${MEMBERSHIP_REFUND_FORMULA}。0円以下になるときは返金しません。ご請求は、お問い合わせフォームからお受けします。`;

const NO_REFUND =
  "お申し込みの後の取り消しと、お支払い後の返金はお受けしていません（法令で認められる場合を除きます）。";
const GOOGLE_PLAY_REFUND =
  "Google Play で購入してから48時間以内は、Google Play に払い戻しを申し出られることがあります（Google Play の決まりによります）。";

/** Stripe の支払いの画面の、確定のボタンのそばに出す文（1,200字まで） */
export function stripeCheckoutNote(months: MembershipPlanMonths = 1): string {
  const plan = membershipPlan(months);
  const charge =
    months === 1
      ? `1か月ごとに自動で更新され、解約するまで毎月 ${formatYen(plan.totalYen)}（税込）をお支払いいただきます`
      : `${months}か月ごとに自動で更新され、解約するまで${months}か月ごとに ${formatYen(plan.totalYen)}（税込）をお支払いいただきます`;
  return (
    `${charge}（友だち紹介の無料の期間があるときは、その後から）。` +
    "解約は Sakini のマイページの「お支払い・解約の管理」から、いつでもできます。" +
    (months === 1
      ? ""
      : "期間の途中で退会したときの返金は、利用規約と特定商取引法に基づく表記のとおりです。")
  );
}

/** 月額のプランの、Stripe の支払いの画面の文 */
export const STRIPE_CHECKOUT_NOTE = stripeCheckoutNote(1);

/**
 * 最終確認画面に出す事項。
 * months：プランの期間（既定は月額）。
 * price：Google Play では、ストアに出ている料金（例：￥2,980。日本の Google Play の料金は税込み）。
 * freeDays：Stripe で、友だち紹介の「1か月無料」による無料の期間（日）。
 */
export function membershipTermItems(
  channel: MembershipChannel,
  options: { months?: MembershipPlanMonths; price?: string; freeDays?: number } = {},
): MembershipTermItem[] {
  const months = options.months ?? 1;
  const stripe = channel === "stripe";
  const price = membershipPlanPriceLabel(months, options.price);
  const freeDays = stripe ? Math.max(0, Math.trunc(options.freeDays ?? 0)) : 0;
  const free = freeDays > 0;
  const every = `${months}か月ごと`;

  return [
    {
      label: "内容",
      body: `Sakini の有料会員（${every}の自動更新）。本マッチングになったお相手とのメッセージを、読む・送ることができます。`,
    },
    {
      label: "料金",
      body:
        (months === 1
          ? `${price}。解約するまで、1か月ごとにかかります。`
          : `${price}。${months}か月分をまとめてお支払いいただき、解約するまで、${every}に同じ額がかかります。`) +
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
        ? `無料の期間（${freeDays}日間）が終わる日に初回分を、以後は${every}の更新日に自動でお支払いいただきます。`
        : stripe
          ? `お申し込みのときに初回分を、以後は${every}の更新日に自動でお支払いいただきます。`
          : `お申し込みのときに初回分を、以後は${every}の更新日に、Google Play から自動でお支払いいただきます。`,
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
        "退会したときも、次のお支払いはありません。" +
        (months === 1 ? "" : "更新日の7日前に、メールでお知らせします。"),
    },
    {
      label: "取り消し・返金",
      body:
        (months === 1
          ? NO_REFUND
          : "お申し込みの後の取り消しはお受けしていません。" +
            `期間の途中で退会したときは、ご請求により、次の額を返金します：${MEMBERSHIP_REFUND_FORMULA}。` +
            "0円以下になるときは返金しません。ご請求は、お問い合わせフォームからお受けします。") +
        (stripe ? "" : GOOGLE_PLAY_REFUND),
    },
  ];
}

/**
 * 特定商取引法に基づく表記に出す、すべてのプランに共通の販売条件（最終確認画面の文と同じ決まり）。
 * 販売価格は、プランごとの料金を並べる
 */
export function membershipSalesTerms(): {
  prices: string[];
  paymentTiming: string;
  cancellation: string;
  refund: string;
} {
  return {
    prices: MEMBERSHIP_PLANS.map((plan) => membershipPlanPriceLabel(plan.months)),
    paymentTiming:
      "お申し込みのときに初回分（3・6・12か月のプランは、その期間の分をまとめて）を、以後はプランの期間ごとの更新日に自動でお支払いいただきます（友だち紹介の無料の期間があるときは、その期間が終わる日に初回分をお支払いいただきます）。",
    cancellation: `マイページの「お支払い・解約の管理」から（アプリで申し込んだときは Google Play の「定期購入」から）、いつでも解約できます。次の更新日より前に解約すると、次のお支払いはありません。解約した後も、お支払い済みの期間の終わりまでご利用いただけます。退会したときも、次のお支払いはありません。${MEMBERSHIP_RENEWAL_NOTICE}`,
    refund: `お申し込みの後の取り消しはお受けしていません。月額のプランは、お支払い後の返金をお受けしていません（法令で認められる場合を除きます）。${MEMBERSHIP_REFUND_RULE}`,
  };
}

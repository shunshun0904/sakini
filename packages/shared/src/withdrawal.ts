/**
 * 退会の手前の1画面（設計判断 125。Notion #98。Web・アプリで共通）。
 * 設定の「退会の手続きへ」を押したあと、「お相手探しをお休みする」「有料会員だけやめる」「退会する」を
 * 同じ大きさ・同じ扱いで並べて選んでもらう。引き止めはこの1回だけで、「退会する」を選ぶといつもの退会の確認へ進む。
 * お休みも有料会員だけやめるも使えない人には、この画面を出さずに退会の確認へそのまま進む（手順を増やさない）。
 * どれが選ばれたかは、退会の理由と同じく利用者と結び付けずに数える（withdrawal_choices）
 */

import {
  MEMBERSHIP_MONTHLY_YEN,
  MEMBERSHIP_REFUND_FEE_YEN,
  formatYen,
  isMembershipPlanMonths,
  japanCalendarDay,
  membershipPlan,
  membershipPlanName,
  membershipRefundBreakdown,
} from "./billing";

/** 選択肢（並べる順。DB の withdrawal_choices.choice と同じ値） */
export const WITHDRAWAL_CHOICES = ["pause", "end_membership", "withdraw"] as const;
export type WithdrawalChoice = (typeof WITHDRAWAL_CHOICES)[number];

/** 有料会員の申し込みの手段（subscriptions.provider。Web の Stripe か、アプリの Google Play か。設計判断 106） */
export type MembershipProvider = "stripe" | "google_play";

/** 有料会員の状態（本人が読める subscriptions の行の一部）。行がなければ null */
export type MembershipRow = {
  provider: string;
  status: string;
  cancel_at_period_end: boolean | null;
} | null;

/** 有料会員として続いている状態（DB の can_message・messaging_access と同じ） */
const ONGOING_STATUSES: readonly string[] = ["active", "trialing", "past_due"];

/**
 * 「有料会員だけやめる」を出せるか：有料会員が続いていて、まだ解約（自動更新の停止）をしていないとき、
 * その申し込みの手段を返す。出さないときは null（有料会員でない人・解約の予約が済んでいる人）
 */
export function cancellableMembership(row: MembershipRow): MembershipProvider | null {
  if (!row || !ONGOING_STATUSES.includes(row.status) || row.cancel_at_period_end) return null;
  return row.provider === "google_play" ? "google_play" : "stripe";
}

/**
 * 退会の手前の画面に並べる選択肢。お休みは、お休みにできる人（利用中）だけ。お休み中の人には出さない。
 * 有料会員だけやめるは、解約できる有料会員だけ。退会するは必ず出す
 */
export function withdrawalOptions(input: {
  /** お相手探しのお休みを切り替えられるか（利用中・お休み中。設定の API と同じ条件） */
  canPause: boolean;
  /** いまお休み中か */
  paused: boolean;
  /** 解約できる有料会員の申し込みの手段（cancellableMembership の結果） */
  membership: MembershipProvider | null;
}): WithdrawalChoice[] {
  const options: WithdrawalChoice[] = [];
  if (input.canPause && !input.paused) options.push("pause");
  if (input.membership) options.push("end_membership");
  options.push("withdraw");
  return options;
}

/** 選ぶ画面を出すか（退会のほかに選べるものがあるときだけ。なければ退会の確認へそのまま進む） */
export function needsWithdrawalChoice(options: readonly WithdrawalChoice[]): boolean {
  return options.some((option) => option !== "withdraw");
}

/** 選ぶ画面の文言（3つは同じ大きさ・同じ扱いで並べる。どれかを目立たせない） */
export const WITHDRAWAL_CHOICE_TEXT = {
  title: "どうしますか？",
  lead: "退会のほかに、アカウントを残したまま選べる方法もあります。",
  options: {
    pause: {
      label: "お相手探しをお休みする",
      description:
        "アカウントは残ります。お休み中は、あなたのAIが新しいお相手と話しません。設定からいつでも戻せます。",
    },
    end_membership: {
      label: "有料会員だけやめる",
      description: "アカウントは残したまま、有料会員を解約します。",
    },
    withdraw: {
      label: "退会する",
      description:
        "プロフィールやあなたのAIを削除し、ログインできなくなります。次の画面で確認します。",
    },
  },
  /** お休みにしたあと */
  paused: "お相手探しをお休みにしました。設定の「お相手探しをお休みする」から、いつでも戻せます。",
  /** 有料会員だけやめる：申し込みの手段ごとの解約の案内 */
  membership: {
    /** Web で、Stripe で申し込んだ人（お支払い・解約の管理の画面へ移る） */
    stripe: "お支払い・解約の管理の画面へ移ります。そこで解約の手続きをしてください。",
    /**
     * アプリで、Web（Stripe）で申し込んだ人。アプリからは Web の支払いの画面を開かない（ストアの決まり。
     * 設計判断 70）ので、文で案内するだけにする
     */
    stripeInApp:
      "Web で申し込んだ有料会員は、Web のマイページの「お支払い・解約の管理」から解約できます。アカウントはそのまま残ります。",
    /** Google Play で申し込んだ人 */
    googlePlay:
      "Google Play ストアの「定期購入」の画面で、解約の手続きをしてください。アカウントはそのまま残ります。",
  },
  cancel: "やめる",
} as const;

/** 退会の確認の返金の案内に使う、有料会員の行の列（本人が読める subscriptions の列）。行がなければ null */
export type WithdrawalRefundRow = {
  status: string;
  plan_months: number | null;
  current_period_end: string | null;
} | null;

/** 退会の確認に出す返金の案内 */
export type WithdrawalRefundNotice = {
  title: string;
  /** 今日退会したときの返金の目安と、請求の仕方 */
  text: string;
};

/**
 * 退会の確認に出す返金の案内（設計判断 133。Web・アプリで共通）。3・6・12か月のプランの期間の途中の有料会員だけに出し、
 * 今日退会したときの返金の目安と、請求の仕方を知らせる。目安は、値引きのない額を払ったとして数える
 * （数え方は運営の画面「返金の計算」と同じ membershipRefundBreakdown。日付は日本の暦の日付）。
 * 月額のプラン・有料会員でない人・今の期間を払っていない人（無料の期間・支払いの再試行中）には出さない（null）。
 * 解約の予約が済んでいても、今の期間の途中で退会すれば返金の対象なので出す
 */
export function withdrawalRefundNotice(
  row: WithdrawalRefundRow,
  now: Date = new Date(),
): WithdrawalRefundNotice | null {
  if (!row || row.status !== "active" || !row.current_period_end) return null;
  const months = row.plan_months;
  if (!isMembershipPlanMonths(months) || months === 1) return null;
  const periodEnd = new Date(row.current_period_end);
  if (!Number.isFinite(periodEnd.getTime())) return null;
  const plan = membershipPlan(months);
  const breakdown = membershipRefundBreakdown({
    planMonths: months,
    paidYen: plan.totalYen,
    renewsOn: japanCalendarDay(periodEnd),
    withdrawnOn: japanCalendarDay(now),
  });
  if (!breakdown) return null;
  const name = membershipPlanName(months);
  const calculation = `${name}の ${formatYen(plan.totalYen)} から、${formatYen(MEMBERSHIP_MONTHLY_YEN)} × ${breakdown.usedMonths}か月分（1か月に満たない日は1か月）と事務手数料 ${formatYen(MEMBERSHIP_REFUND_FEE_YEN)} を引いた額`;
  const estimate =
    breakdown.refundYen > 0
      ? `今日退会すると、返金の目安は ${formatYen(breakdown.refundYen)} です（${calculation}）。` +
        "返金は、退会した後に、お問い合わせフォームからご請求ください（ログインしなくても送れます）。" +
        "お申し込みのときのメールアドレスを書いてください。"
      : `今日退会すると、返金はありません（${calculation}が、0円以下になるため）。`;
  return {
    title: `${name}の期間の途中で退会するときの返金`,
    text:
      estimate +
      "目安は、値引きのない額をお支払いいただいたとして計算しています。友だち紹介の値引きがあったときは、お支払いの額で計算します。",
  };
}

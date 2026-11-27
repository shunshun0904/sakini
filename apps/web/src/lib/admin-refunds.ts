import {
  isMembershipPlanMonths,
  membershipPlan,
  membershipRefundBreakdown,
  type MembershipPlanMonths,
  type MembershipRefundBreakdown,
} from "@sakini/shared";

/**
 * 運営の画面「返金の計算」（設計判断 132・133）：3・6・12か月のプランを期間の途中で退会した人から請求があったときの
 * 返金の額を、規約の式（払った額 − 2,980円 × 使った月数 − 事務手数料 1,000円）で出す。
 * 払った額・更新日・退会した日は、Stripe か Google Play の注文で確かめて入れる（DB は読まない。
 * 計算はブラウザの中だけで行い、入れた値は送らない）
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type RefundInput = {
  months: string | undefined;
  paid: string | undefined;
  /** 次の更新日（今の期間の終わり）。YYYY-MM-DD */
  renews: string | undefined;
  /** 退会した日。YYYY-MM-DD */
  withdrawn: string | undefined;
};

export type RefundEstimate =
  | ({ kind: "ok"; months: MembershipPlanMonths; paidYen: number } & MembershipRefundBreakdown)
  | { kind: "error"; message: string };

/**
 * 暦の日付（YYYY-MM-DD）を、月の数え方がずれないよう UTC の0時として読む（運営が入れるのは日付だけなので、
 * 日本時間に直すと月の初めの日が前の月の終わりになり、月の数え方がずれる）
 */
function dayOf(value: string): Date | null {
  if (!DATE_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
}

/**
 * 返金の額を出す（数え方は @sakini/shared の membershipRefundBreakdown。退会の確認に出す目安と同じ）。
 * 退会した日は、その日まで使ったものとして数える（1か月に満たない日は1か月）。
 * 入れた値の形が違う・月額のプラン・退会した日が期間の外のときは、理由を返す
 */
export function refundEstimate(input: RefundInput): RefundEstimate {
  const months = Number(input.months);
  if (!isMembershipPlanMonths(months)) {
    return { kind: "error", message: "プランを選んでください。" };
  }
  if (months === 1) {
    return { kind: "error", message: "月額のプランは返金しません（規約 第6条）。" };
  }
  const paidYen = Number(input.paid);
  if (!Number.isInteger(paidYen) || paidYen < 0 || paidYen > membershipPlan(months).totalYen) {
    return {
      kind: "error",
      message: `払った額は、0〜${membershipPlan(months).totalYen.toLocaleString("en-US")}円の整数で入れてください。`,
    };
  }
  const periodEnd = dayOf(input.renews ?? "");
  const withdrawnOn = dayOf(input.withdrawn ?? "");
  if (!periodEnd || !withdrawnOn) {
    return { kind: "error", message: "更新日と退会した日を入れてください。" };
  }
  const breakdown = membershipRefundBreakdown({
    planMonths: months,
    paidYen,
    renewsOn: periodEnd,
    withdrawnOn,
  });
  if (!breakdown) {
    return {
      kind: "error",
      message: "退会した日が、今の期間（前の更新日から次の更新日の前日まで）の中にありません。",
    };
  }
  return { kind: "ok", months, paidYen, ...breakdown };
}

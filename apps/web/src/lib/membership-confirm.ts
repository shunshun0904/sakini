import { isMembershipPlanMonths, type MembershipPlanMonths } from "@sakini/shared";

/** 有料会員の申し込みの直前の確認の画面（最終確認画面。特定商取引法 第12条の6。設計判断 110） */
export const MEMBERSHIP_CONFIRM_PATH = "/membership/confirm";

/**
 * 最終確認画面の URL（申し込みの後に戻る画面と、選んだプランを付ける。設計判断 131）。
 * ブラウザでも使うので、サーバーだけの処理は置かない
 */
export function membershipConfirmUrl(returnTo?: string, months?: MembershipPlanMonths): string {
  const params = new URLSearchParams();
  if (months !== undefined) params.set("plan", String(months));
  if (returnTo) params.set("returnTo", returnTo);
  const query = params.toString();
  return query ? `${MEMBERSHIP_CONFIRM_PATH}?${query}` : MEMBERSHIP_CONFIRM_PATH;
}

/**
 * 画面の URL の plan（例：?plan=12）から、出しているプランのうち選ぶものを決める。
 * 形が違う・出していないプランなら、出しているプランの最初（月額）
 */
export function selectedPlanMonths(
  value: string | string[] | undefined,
  offered: readonly MembershipPlanMonths[],
): MembershipPlanMonths {
  const raw = typeof value === "string" && /^\d{1,2}$/.test(value) ? Number(value) : NaN;
  if (isMembershipPlanMonths(raw) && offered.includes(raw)) return raw;
  return offered[0] ?? 1;
}

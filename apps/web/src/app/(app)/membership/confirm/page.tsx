import type { Metadata } from "next";
import Link from "next/link";
import {
  MEMBERSHIP_CONFIRM_TEXT,
  PATHS,
  membershipPlan,
  membershipPlanName,
  membershipTermItems,
  formatYen,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";
import { offeredMembershipPlanMonths } from "@/lib/billing";
import { checkoutBlock } from "@/lib/membership-checkout";
import { membershipConfirmUrl, selectedPlanMonths } from "@/lib/membership-confirm";
import { requirePageAccess } from "@/lib/onboarding";
import { safeNextPath } from "@/lib/redirect";
import { freeMonthsForCheckout } from "@/lib/referral-rewards";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ConfirmCheckoutButton } from "./confirm-button";

export const metadata: Metadata = { title: MEMBERSHIP_CONFIRM_TEXT.title };

/**
 * 有料会員の申し込みの最終確認画面（特定商取引法 第12条の6。設計判断 110）。
 * カードの入力（Stripe）に移る前に、申し込みの内容（内容・料金・支払いの方法と時期・使える時期・解約・取り消しと返金）を
 * まとめて出す。プランは月額と3・6・12か月（設計判断 131）で、選んだプラン（URL の ?plan=）の内容を出す。
 * 「この内容で申し込む」を押すと、そのプランの Stripe の支払いの画面へ移る
 */
export default async function MembershipConfirmPage(props: PageProps<"/membership/confirm">) {
  const searchParams = await props.searchParams;
  const returnTo = safeNextPath(
    typeof searchParams.returnTo === "string" ? searchParams.returnTo : null,
    PATHS.mypage,
  );
  const offered = offeredMembershipPlanMonths();
  const months = selectedPlanMonths(searchParams.plan, offered);
  const { supabase, user } = await requirePageAccess(
    PATHS.mypage,
    membershipConfirmUrl(returnTo, months),
  );
  const block = await checkoutBlock(supabase, user.id);
  // 本人の認証と状態を確かめた後に、友だち紹介の特典（無料の期間）を読むため service role を使う
  const freeDays = block
    ? 0
    : (await freeMonthsForCheckout(createSupabaseAdminClient(), user.id)).trialDays;
  const items = membershipTermItems("stripe", { months, freeDays });

  return (
    <div className="space-y-5">
      <PageTitle title={MEMBERSHIP_CONFIRM_TEXT.title} lead={MEMBERSHIP_CONFIRM_TEXT.lead} />
      {block ? (
        <div className="space-y-4">
          <Alert tone="info">{block.message}</Alert>
          <ButtonLink href={returnTo} variant="secondary">
            戻る
          </ButtonLink>
        </div>
      ) : (
        <div className="space-y-4">
          {offered.length > 1 ? (
            <nav aria-label={MEMBERSHIP_CONFIRM_TEXT.planLegend} className="space-y-2">
              <p className="text-sm font-bold">{MEMBERSHIP_CONFIRM_TEXT.planLegend}</p>
              <ul className="grid grid-cols-2 gap-2">
                {offered.map((option) => {
                  const plan = membershipPlan(option);
                  const selected = option === months;
                  return (
                    <li key={option}>
                      <Link
                        href={membershipConfirmUrl(returnTo, option)}
                        replace
                        scroll={false}
                        aria-current={selected ? "true" : undefined}
                        className={`block rounded-2xl border-2 px-3 py-2.5 text-sm ${
                          selected ? "border-brand bg-brand-soft/60" : "border-line bg-surface"
                        }`}
                      >
                        <span className="block font-bold">{membershipPlanName(option)}</span>
                        <span className="block">
                          {option === 1
                            ? `月額 ${formatYen(plan.totalYen)}`
                            : `${formatYen(plan.totalYen)}（1か月あたり ${formatYen(plan.perMonthYen)}）`}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted">料金はどれも税込みです。</p>
            </nav>
          ) : null}
          <dl
            aria-label="お申し込みの内容"
            className="divide-y divide-line rounded-2xl border border-line bg-surface"
          >
            {items.map((item) => (
              <div key={item.label} className="grid gap-1 px-4 py-3">
                <dt className="text-sm font-bold">{item.label}</dt>
                <dd className="text-sm">{item.body}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted">
            お申し込みの前に、
            <Link href={PATHS.terms} className="underline">
              利用規約
            </Link>
            、
            <Link href={PATHS.commerce} className="underline">
              特定商取引法に基づく表記
            </Link>
            、
            <Link href={PATHS.privacy} className="underline">
              プライバシーポリシー
            </Link>
            をご確認ください。
          </p>
          <ConfirmCheckoutButton
            returnTo={returnTo}
            months={months}
            label={MEMBERSHIP_CONFIRM_TEXT.stripeButton}
          />
          <p className="text-xs text-muted">{MEMBERSHIP_CONFIRM_TEXT.stripeNote}</p>
          <Link href={returnTo} className="block text-center text-sm text-muted underline">
            申し込まずに戻る
          </Link>
        </div>
      )}
    </div>
  );
}

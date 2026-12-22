import type { Metadata } from "next";
import Link from "next/link";
import type { ComponentType, SVGProps } from "react";
import {
  AI_PROMISE_TEXT,
  MEMBERSHIP_LONG_PLANS_NOTE,
  MEMBERSHIP_PRICE_INLINE,
  MEMBERSHIP_PRICE_LABEL,
  PATHS,
  calculateAge,
  isMembershipPlanMonths,
  membershipPlanName,
  prefectureName,
  referralRewardKind,
  todayInJapan,
} from "@sakini/shared";
import { Avatar } from "@/components/avatar";
import { FreePeriodNotice } from "@/components/free-period-notice";
import { ChatIcon, ChevronRightIcon, HeartIcon, SparkleIcon, UserIcon } from "@/components/icons";
import { InviteCard } from "@/components/invite-card";
import { ProfileCompletenessCard } from "@/components/profile-completeness";
import { MembershipButton } from "@/components/membership-button";
import { Phrases } from "@/components/phrases";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { requirePageAccess } from "@/lib/onboarding";
import { avatarPhotoUrls } from "@/lib/photos";
import { GOOGLE_PLAY_MANAGE_MESSAGE, GOOGLE_PLAY_SUBSCRIPTIONS_URL } from "@/lib/membership-text";
import { loadProfileCompleteness } from "@/lib/profile-completeness";
import { loadReferralSummary } from "@/lib/referral-rewards";
import { getServicePhase } from "@/lib/service-phase";

export const metadata: Metadata = { title: "マイページ" };

type Item = {
  href: string;
  label: string;
  note?: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
};

function MenuList({ label, items }: { label: string; items: Item[] }) {
  return (
    <nav aria-label={label}>
      <ul className="glass divide-y divide-line/70 overflow-hidden rounded-[var(--radius-card)]">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.href + item.label}>
              <Link
                href={item.href}
                className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-brand-soft/40"
              >
                {Icon ? (
                  <span className="flex size-9 items-center justify-center rounded-full bg-brand-soft text-brand dark:text-brand-strong">
                    <Icon width={18} height={18} />
                  </span>
                ) : null}
                <span className="min-w-0 flex-1">
                  <Phrases className="block font-bold" text={item.label} />
                  {item.note ? (
                    <Phrases className="block text-xs text-muted" text={item.note} />
                  ) : null}
                </span>
                <ChevronRightIcon width={18} height={18} className="shrink-0 text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** マイページ：自分のプロフィール、有料会員、あなたのAI、設定への入口 */
export default async function MyPage(props: PageProps<"/mypage">) {
  const { supabase, user, state } = await requirePageAccess(PATHS.mypage);
  const params = await props.searchParams;
  const profile = state.profileRow;
  const [photos, accessResult, providerResult, referral, phase, completeness] = await Promise.all([
    avatarPhotoUrls(supabase, [user.id], { approvedOnly: false }),
    supabase.rpc("messaging_access"),
    // 有料会員の申し込みの手段（Web の Stripe か、アプリの Google Play か。設計判断 106）
    supabase
      .from("subscriptions")
      .select("provider, plan_months")
      .eq("user_id", user.id)
      .maybeSingle(),
    // 友だち紹介の状況は、読めなくてもマイページは出す
    loadReferralSummary(supabase, user.id).catch((error: unknown) => {
      console.error("[mypage] failed to load the referral summary", error);
      return null;
    }),
    getServicePhase(),
    loadProfileCompleteness(supabase, user.id),
  ]);
  const access = accessResult.data?.[0];
  const viaGooglePlay = providerResult.data?.provider === "google_play";
  const planMonths = providerResult.data?.plan_months;
  const name = profile.display_name ?? "あなた";
  const age = profile.birth_date ? calculateAge(profile.birth_date, todayInJapan()) : null;
  const paused = profile.status === "paused";

  return (
    <div className="space-y-6">
      <section className="flex flex-col items-center gap-2 rounded-[var(--radius-card)] bg-gradient-to-b from-brand-soft to-surface px-6 pb-6 pt-8 text-center">
        <Avatar name={name} url={photos.get(user.id)} size={104} className="ring-4 ring-surface" />
        <h1 className="mt-2 text-2xl font-extrabold">{name}</h1>
        <p className="text-sm text-muted">
          {[age !== null ? `${age}歳` : null, prefectureName(profile.prefecture)]
            .filter(Boolean)
            .join("・")}
        </p>
        {paused ? (
          <span className="rounded-full bg-warn-soft px-3 py-1 text-xs font-bold text-warn">
            お相手探しはお休み中
          </span>
        ) : null}
        <div className="mt-3 w-full">
          <ButtonLink href={PATHS.profile} variant="secondary">
            プロフィールと写真を編集
          </ButtonLink>
        </div>
      </section>

      <ProfileCompletenessCard completeness={completeness} />

      {params.billing === "success" ? (
        <Alert tone="ok" title="お申し込みありがとうございます">
          有料会員の反映まで、少し時間がかかることがあります。反映されると、メッセージを読む・送ることができます。
        </Alert>
      ) : null}

      <section className="glass space-y-3 rounded-[var(--radius-card)] p-5">
        <h2 className="font-bold">メッセージのご利用</h2>
        {access?.reason === "female" ? (
          <p className="text-sm">女性は、本マッチング後のメッセージも無料でご利用いただけます。</p>
        ) : access?.reason === "subscribed" ? (
          <>
            <p className="text-sm">
              <span className="mr-2 rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">
                有料会員
                {isMembershipPlanMonths(planMonths) ? `（${membershipPlanName(planMonths)}）` : ""}
              </span>
              {access.current_period_end
                ? access.cancel_at_period_end
                  ? `解約の予約済み：${formatDate(access.current_period_end)}までご利用いただけます`
                  : `次の更新日：${formatDate(access.current_period_end)}`
                : null}
            </p>
            {viaGooglePlay ? (
              <p className="text-sm text-muted">
                {GOOGLE_PLAY_MANAGE_MESSAGE}
                <a
                  href={GOOGLE_PLAY_SUBSCRIPTIONS_URL}
                  className="ml-1 underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google Play の定期購入を開く
                </a>
              </p>
            ) : (
              <MembershipButton mode="portal" label="お支払い・解約の管理" variant="secondary" />
            )}
          </>
        ) : access?.reason === "beta" ? (
          <>
            <FreePeriodNotice phase={phase} />
            <p className="text-sm text-muted">
              正式公開の後は、本マッチング後のメッセージを読む・送るのに有料会員（
              {MEMBERSHIP_PRICE_INLINE}）が必要です。申し込みは正式公開の後に始まります。
            </p>
          </>
        ) : (
          <>
            <p className="text-sm">
              本マッチング後のメッセージを読む・送るには、有料会員への登録が必要です。AIマッチングと本マッチングは無料です。
              <span className="mt-1 block font-bold">{MEMBERSHIP_PRICE_LABEL}</span>
              <span className="block text-muted">{MEMBERSHIP_LONG_PLANS_NOTE}</span>
            </p>
            <MembershipButton mode="checkout" label="有料会員になる" />
          </>
        )}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <Link href={PATHS.pricing} className="underline">
            料金プランを見る
          </Link>
          <Link href={PATHS.commerce} className="underline">
            特定商取引法に基づく表記
          </Link>
        </p>
      </section>

      {referral ? (
        <InviteCard
          summary={referral}
          myKind={referralRewardKind(profile.gender)}
          aiBonusUntilLabel={referral.aiBonusUntil ? formatDate(referral.aiBonusUntil) : null}
          phase={phase}
        />
      ) : null}

      <MenuList
        label="あなたのAIとお相手"
        items={[
          {
            href: PATHS.agent,
            label: "あなたのAI",
            note: "自己紹介と話し方、サンプル会話",
            icon: SparkleIcon,
          },
          { href: PATHS.promise, label: AI_PROMISE_TEXT.link, note: AI_PROMISE_TEXT.linkNote },
          { href: PATHS.proposals, label: "これまでのお相手", icon: HeartIcon },
          { href: PATHS.messages, label: "メッセージ", icon: ChatIcon },
        ]}
      />

      <MenuList
        label="設定とヘルプ"
        items={[
          {
            href: PATHS.settings,
            label: "設定",
            note: "メール通知・お休み・ログアウト・退会",
            icon: UserIcon,
          },
          { href: PATHS.pricing, label: "料金プラン" },
          { href: PATHS.contact, label: "お問い合わせ" },
          { href: PATHS.commerce, label: "特定商取引法に基づく表記" },
          { href: PATHS.terms, label: "利用規約" },
          { href: PATHS.privacy, label: "プライバシーポリシー" },
          { href: PATHS.about, label: "運営者情報" },
        ]}
      />
    </div>
  );
}

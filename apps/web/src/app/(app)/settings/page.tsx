import type { Metadata } from "next";
import Link from "next/link";
import {
  ACQUAINTANCE_TEXT,
  AI_CHAT_TEXT,
  BLOCK_LIST_TEXT,
  EMAIL_CHANGE_TEXT,
  EMAIL_REGISTRATION_TEXT,
  PATHS,
  PROFILE_STATUS_LABELS,
  RESEARCH_TEXT,
  SIGN_OUT_ALL_TEXT,
  cancellableMembership,
  isInServiceFlow,
  withdrawalOptions,
  withdrawalRefundNotice,
  type LocationStatus,
} from "@sakini/shared";
import { Phrases } from "@/components/phrases";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { AiChatSetting } from "./ai-chat-setting";
import { DeleteAccount } from "./delete-account";
import { EmailChange } from "./email-change";
import { LocationSettings } from "./location-settings";
import { ResearchSetting } from "./research-setting";
import { SettingsToggles } from "./settings-toggles";
import { SignOutForm } from "@/components/sign-out-form";
import { WebPushCard } from "@/components/web-push-card";
import { webPushPublicKey } from "@/lib/push-settings";

export const metadata: Metadata = { title: "設定" };

export default async function SettingsPage(props: PageProps<"/settings">) {
  const signOutFailed = (await props.searchParams).signout === "failed";
  const { user, state, supabase } = await requirePageAccess(PATHS.settings);
  const profile = state.profileRow;
  const canPause = profile.status === "active" || profile.status === "paused";

  // 退会の手前の画面（設計判断 125）：有料会員だけやめるを出すか（続いていて、まだ解約していない有料会員だけ）。
  // 退会の確認には、3・6・12か月のプランの期間の途中なら返金の目安と請求の仕方を出す（設計判断 133）
  const subscriptionQuery = supabase
    .from("subscriptions")
    .select("provider, status, cancel_at_period_end, plan_months, current_period_end")
    .eq("user_id", user.id)
    .maybeSingle();
  // AIとの会話（設計判断 190）：運営が使えるようにしている間だけ、受け付けるかの切り替えを出す（読めなければ出さない）
  const aiChatEnabledQuery = canPause ? supabase.rpc("ai_chat_enabled") : null;
  const [{ data: subscription, error: subscriptionError }, aiChatEnabledResult] = await Promise.all(
    [subscriptionQuery, aiChatEnabledQuery],
  );
  if (subscriptionError) throw subscriptionError;
  if (aiChatEnabledResult?.error) {
    console.error("[settings] ai_chat_enabled failed", aiChatEnabledResult.error.code);
  }
  const showAiChat = aiChatEnabledResult?.data === true;
  const membership = cancellableMembership(subscription);
  const refund = withdrawalRefundNotice(subscription);
  const withdrawal = withdrawalOptions({
    canPause,
    paused: profile.status === "paused",
    membership,
  });

  // 位置情報の今の設定（本人に読める列だけ。場所そのもの（マス）は読めない。設計判断 118）
  let location: LocationStatus | null = null;
  if (canPause) {
    const { data, error } = await supabase
      .from("user_locations")
      .select("max_distance_km, updated_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;
    location = data
      ? { enabled: true, maxDistanceKm: data.max_distance_km, updatedAt: data.updated_at }
      : { enabled: false, maxDistanceKm: null, updatedAt: null };
  }

  const webPushKey = webPushPublicKey();

  return (
    <div className="space-y-6">
      <PageTitle title="設定" />

      <Card className="space-y-1 text-sm">
        <p className="text-muted">ログイン中のメールアドレス</p>
        {/* LINE・X などのログインで、まだメールアドレスを登録していない人（設計判断 211） */}
        <p className="font-bold">{user.email || "未登録"}</p>
        <p className="pt-2 text-muted">状態</p>
        <p className="font-bold">{PROFILE_STATUS_LABELS[profile.status]}</p>
      </Card>

      {user.email ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">{EMAIL_CHANGE_TEXT.title}</h2>
          <EmailChange currentEmail={user.email} pendingEmail={user.new_email ?? null} />
        </section>
      ) : (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">{EMAIL_REGISTRATION_TEXT.title}</h2>
          <ButtonLink href={PATHS.email} variant="secondary">
            {EMAIL_REGISTRATION_TEXT.title}へ
          </ButtonLink>
        </section>
      )}

      {isInServiceFlow(state.profile) ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">プロフィール</h2>
          <Card className="divide-y divide-line p-0">
            <Link href={PATHS.profile} className="block px-5 py-4">
              <Phrases text="プロフィール（質問票）と写真の編集" />
            </Link>
            {state.hasActivePersona || state.profile.questionnaire_completed_at ? (
              <Link href={PATHS.agent} className="block px-5 py-4">
                <Phrases text="あなたのAIの確認・作り直し" />
              </Link>
            ) : null}
            <Link href={PATHS.area} className="block px-5 py-4">
              お住まいの地域
            </Link>
          </Card>
        </section>
      ) : null}

      {location ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">位置情報（おおよその場所）</h2>
          <LocationSettings initial={location} />
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">通知とお相手探し</h2>
        <SettingsToggles
          // 退会の手前の画面でお休みにしたときも、切り替えの表示を新しい状態から作り直す
          key={profile.status}
          emailNotifications={profile.email_notifications}
          paused={profile.status === "paused"}
          canPause={canPause}
          discoverable={profile.discoverable}
          autoMatching={profile.auto_matching}
        />
        {/* iPhone への通知（設計判断 252）。鍵を入れて使い始めてから、iPhone・iPad だけに出る */}
        {webPushKey ? <WebPushCard publicKey={webPushKey} place="settings" /> : null}
      </section>

      {showAiChat ? (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">{AI_CHAT_TEXT.settingTitle}</h2>
          <AiChatSetting initial={profile.ai_chat_open} />
        </section>
      ) : null}

      {/* 知り合いを避ける（設計判断 207）。審査待ちなど、使い始める前から登録できるよう、状態によらず出す */}
      <section className="space-y-2">
        <h2 className="text-lg font-bold">{ACQUAINTANCE_TEXT.title}</h2>
        <Card className="p-0">
          <Link href={PATHS.acquaintances} className="block px-5 py-4">
            <span className="block">{ACQUAINTANCE_TEXT.settingsLink}</span>
            <span className="mt-1 block text-sm text-muted">
              {ACQUAINTANCE_TEXT.settingsDescription}
            </span>
          </Link>
        </Card>
      </section>

      {canPause ? (
        // ブロックの解除と、さがすで非表示にした人を戻す（設計判断 182）
        <section className="space-y-2">
          <h2 className="text-lg font-bold">ブロックと非表示</h2>
          <Card className="p-0">
            <Link href={PATHS.blocks} className="block px-5 py-4">
              <span className="block">{BLOCK_LIST_TEXT.title}</span>
              <span className="mt-1 block text-sm text-muted">
                {BLOCK_LIST_TEXT.settingsDescription}
              </span>
            </Link>
          </Card>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-lg font-bold">{RESEARCH_TEXT.sectionTitle}</h2>
        <ResearchSetting initial={profile.research_participation} />
      </section>

      <section className="space-y-2">
        <SignOutForm action="/auth/signout">
          <button
            type="submit"
            className="w-full rounded-full border border-line bg-surface py-3 font-bold"
          >
            ログアウト
          </button>
        </SignOutForm>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold">{SIGN_OUT_ALL_TEXT.title}</h2>
        <p className="text-sm text-muted">{SIGN_OUT_ALL_TEXT.description}</p>
        {signOutFailed ? <Alert tone="danger">{SIGN_OUT_ALL_TEXT.failed}</Alert> : null}
        <SignOutForm action="/auth/signout?scope=all">
          <Button type="submit" variant="secondary">
            {SIGN_OUT_ALL_TEXT.submit}
          </Button>
        </SignOutForm>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold">退会</h2>
        <DeleteAccount options={withdrawal} membership={membership} refund={refund} />
      </section>
    </div>
  );
}

import type { Metadata } from "next";
import {
  AGE_RETRY_BLOCKED_TEXT,
  AGE_STEP_TEXT,
  PATHS,
  PRELAUNCH_INVITE_LEAD,
  REVERIFICATION_TEXT,
  ageRetryBlockedText,
  isReverificationRequested,
  documentTypeLabel,
  isSelfiePose,
  needsAgeVerificationSubmission,
  referralRewardKind,
  resolveNextPath,
} from "@sakini/shared";
import { HelpLink } from "@/components/help-link";
import { InviteCard } from "@/components/invite-card";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { requirePageAccess } from "@/lib/onboarding";
import { loadReferralSummary } from "@/lib/referral-rewards";
import { getServicePhase } from "@/lib/service-phase";
import { AgeVerificationForm } from "./age-verification-form";

export const metadata: Metadata = { title: "年齢確認" };

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Tokyo",
  }).format(new Date(value));
}

export default async function AgeVerificationPage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.age);

  const { data: latest } = await supabase
    .from("age_verifications")
    .select("status, document_type, reject_reason, created_at, reviewed_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (needsAgeVerificationSubmission(state)) {
    // 却下が上限に達したら（同じ人の登録として却下したときも）、出し直しのフォームの代わりに
    // お問い合わせへ案内する（設計判断 80・188）
    const { data: retry, error: retryError } = await supabase.rpc("age_verification_retry");
    if (retryError) throw retryError;
    if (retry?.[0]?.blocked) {
      const blocked = ageRetryBlockedText(latest?.reject_reason);
      return (
        <div className="space-y-6">
          <OnboardingSteps current="age" />
          <PageTitle title="年齢確認" />
          <Alert tone="danger" title={blocked.title}>
            {blocked.body}
          </Alert>
          {blocked === AGE_RETRY_BLOCKED_TEXT &&
          latest?.status === "rejected" &&
          latest.reject_reason ? (
            <p className="text-sm text-muted">前回の理由：{latest.reject_reason}</p>
          ) : null}
          <ButtonLink href={PATHS.contact}>お問い合わせ</ButtonLink>
        </div>
      );
    }
    // 顔認証の自撮りのポーズ（サーバーが選ぶ。申請するまでは同じポーズ）
    const { data: pose, error: poseError } = await supabase.rpc("issue_selfie_pose");
    if (poseError) throw poseError;
    if (!isSelfiePose(pose)) throw new Error(`unknown selfie pose: ${String(pose)}`);
    // あなたのAIができてから来た人には、最後の手続きだと伝える（設計判断 135）
    const ready =
      state.hasActivePersona &&
      !isReverificationRequested(state.profile) &&
      latest?.status !== "rejected";
    return (
      <div>
        <OnboardingSteps current="age" />
        <PageTitle
          title="年齢確認"
          lead={
            <>
              {ready ? AGE_STEP_TEXT.readyPrefix : null}
              {AGE_STEP_TEXT.lead}
              <HelpLink to="age-check" label="年齢確認" newTab className="ml-1" />
            </>
          }
        />
        {isReverificationRequested(state.profile) ? (
          <div className="mb-4">
            <Alert tone="warn" title={REVERIFICATION_TEXT.title}>
              {REVERIFICATION_TEXT.body}
            </Alert>
          </div>
        ) : null}
        {latest?.status === "rejected" ? (
          <div className="mb-4">
            <Alert tone="danger" title="提出いただいた書類・自撮りでは確認できませんでした">
              理由：{latest.reject_reason}
              <br />
              もう一度提出してください。
            </Alert>
          </div>
        ) : null}
        <AgeVerificationForm
          userId={user.id}
          initialBirthDate={state.profileRow.birth_date}
          pose={pose}
        />
      </div>
    );
  }

  const next = resolveNextPath(state);
  const reverify = isReverificationRequested(state.profile);
  const approved = state.profile.age_verified_at !== null && !reverify;
  // 登録を終えて審査を待つ間は、友だちの招待とサンプル会話のシェアを勧める（設計判断 143。
  // 招待は読めなければ出さない）
  const waiting = !approved && !reverify && next === PATHS.age;
  const [phase, referral] = waiting
    ? await Promise.all([
        getServicePhase(),
        loadReferralSummary(supabase, user.id).catch((error: unknown) => {
          console.error("[age] failed to load the referral summary", error);
          return null;
        }),
      ])
    : [null, null];

  return (
    <div className="space-y-6">
      <OnboardingSteps current="age" />
      <PageTitle
        title={
          reverify
            ? REVERIFICATION_TEXT.pendingTitle
            : approved
              ? "年齢確認が完了しています"
              : AGE_STEP_TEXT.pendingTitle
        }
        lead={
          reverify
            ? REVERIFICATION_TEXT.pendingBody
            : approved
              ? "ありがとうございました。"
              : next === PATHS.profile || next === PATHS.agent
                ? AGE_STEP_TEXT.pendingWithStepsLeft
                : AGE_STEP_TEXT.pendingReady
        }
      />
      {latest ? (
        <Card>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">書類</dt>
            <dd>{documentTypeLabel(latest.document_type)}</dd>
            <dt className="text-muted">提出日時</dt>
            <dd>{formatDateTime(latest.created_at)}</dd>
            <dt className="text-muted">状態</dt>
            <dd className="font-bold">{approved ? "承認済み" : "審査待ち"}</dd>
          </dl>
        </Card>
      ) : null}
      {!approved ? (
        <Alert tone="info">承認までは、AIマッチングとメッセージは使えません。</Alert>
      ) : null}
      {next !== PATHS.age ? (
        <ButtonLink href={next}>{next === PATHS.home ? "ホームへ" : "次へ進む"}</ButtonLink>
      ) : waiting ? (
        <section aria-labelledby="while-waiting" className="space-y-4">
          <h2 id="while-waiting" className="text-lg font-bold">
            審査を待つ間に
          </h2>
          {referral && phase ? (
            <InviteCard
              summary={referral}
              myKind={referralRewardKind(state.profileRow.gender)}
              aiBonusUntilLabel={referral.aiBonusUntil ? formatDate(referral.aiBonusUntil) : null}
              phase={phase}
              lead={phase === "prelaunch" ? PRELAUNCH_INVITE_LEAD : undefined}
            />
          ) : null}
          <ButtonLink href={`${PATHS.agent}#sample`} variant="secondary">
            サンプル会話をシェアする
          </ButtonLink>
        </section>
      ) : (
        <ButtonLink href={PATHS.agent} variant="secondary">
          あなたのAIを確認する
        </ButtonLink>
      )}
    </div>
  );
}

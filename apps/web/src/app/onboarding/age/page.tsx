import type { Metadata } from "next";
import {
  PATHS,
  documentTypeLabel,
  needsAgeVerificationSubmission,
  resolveNextPath,
} from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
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
    return (
      <div>
        <OnboardingSteps current="age" />
        <PageTitle
          title="年齢確認"
          lead="法律により、18歳以上であることの確認が必要です。年齢と生年月日がわかる書類の画像を提出してください。運営が目視で確認します。"
        />
        {latest?.status === "rejected" ? (
          <div className="mb-4">
            <Alert tone="danger" title="提出いただいた書類では確認できませんでした">
              理由：{latest.reject_reason}
              <br />
              お手数ですが、もう一度提出してください。
            </Alert>
          </div>
        ) : null}
        <AgeVerificationForm userId={user.id} initialBirthDate={state.profileRow.birth_date} />
      </div>
    );
  }

  const next = resolveNextPath(state);
  const approved = state.profile.age_verified_at !== null;

  return (
    <div className="space-y-6">
      <OnboardingSteps current={approved ? "agent" : "age"} />
      <PageTitle
        title={approved ? "年齢確認が完了しています" : "年齢確認の審査中です"}
        lead={
          approved
            ? "ありがとうございました。"
            : "審査が終わるとメールでお知らせします。審査を待つ間に、質問票とエージェントの準備を進められます。"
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
        <Alert tone="info">
          承認されるまでは、エージェントの会話・提案・メッセージには参加できません。
        </Alert>
      ) : null}
      {next !== PATHS.age ? (
        <ButtonLink href={next}>{next === PATHS.home ? "ホームへ" : "次へ進む"}</ButtonLink>
      ) : (
        <ButtonLink href={PATHS.agent} variant="secondary">
          エージェントを確認する
        </ButtonLink>
      )}
    </div>
  );
}

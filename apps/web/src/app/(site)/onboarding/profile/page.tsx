import type { Metadata } from "next";
import {
  PATHS,
  QUESTIONNAIRE_INTRO,
  STORAGE_BUCKETS,
  findQuestion,
  questionnaireSizeText,
  type AnswerValue,
  type Answers,
} from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { getServiceArea } from "@/lib/service-area";
import type { OwnPhoto } from "./photo-manager";
import { QuestionnaireWizard } from "./questionnaire-wizard";

export const metadata: Metadata = { title: "プロフィール質問票" };

export default async function ProfilePage(props: PageProps<"/onboarding/profile">) {
  const { supabase, user, state } = await requirePageAccess(PATHS.profile);
  const { step } = await props.searchParams;

  const [answersResult, photosResult, serviceArea] = await Promise.all([
    supabase.from("questionnaire_answers").select("question_id, answer").eq("user_id", user.id),
    supabase
      .from("photos")
      .select("id, storage_path, review_status")
      .eq("user_id", user.id)
      .order("sort_order"),
    getServiceArea(),
  ]);
  if (answersResult.error) throw answersResult.error;
  if (photosResult.error) throw photosResult.error;

  const initialAnswers: Answers = Object.fromEntries(
    (answersResult.data ?? []).map((row) => [row.question_id, row.answer as AnswerValue]),
  );

  const rows = photosResult.data ?? [];
  const signed =
    rows.length > 0
      ? await supabase.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(
          rows.map((p) => p.storage_path),
          60 * 60,
        )
      : { data: [] };
  const photos: OwnPhoto[] = rows.map((row) => ({
    id: row.id,
    storagePath: row.storage_path,
    reviewStatus: row.review_status,
    signedUrl: signed.data?.find((s) => s.path === row.storage_path)?.signedUrl ?? null,
  }));

  const alreadyCompleted = state.profile.questionnaire_completed_at !== null;

  return (
    <div>
      {alreadyCompleted ? null : <OnboardingSteps current="profile" />}
      <PageTitle
        title={alreadyCompleted ? "質問票の編集" : "プロフィール質問票"}
        lead={
          alreadyCompleted
            ? `回答をもとに、あなたの代わりに話す「あなたのAI」を作ります。${QUESTIONNAIRE_INTRO.resume}`
            : QUESTIONNAIRE_INTRO.resume
        }
      />
      <QuestionnaireWizard
        intro={
          alreadyCompleted ? undefined : (
            // じっくり派に向けて、手間がかかることと、それが効くことを最初に伝える（設計判断 135）
            <Card className="space-y-2">
              <h2 className="font-bold">{QUESTIONNAIRE_INTRO.title}</h2>
              <p className="text-sm">{QUESTIONNAIRE_INTRO.body}</p>
              <p className="text-sm text-muted">{questionnaireSizeText()}</p>
            </Card>
          )
        }
        userId={user.id}
        initialAnswers={initialAnswers}
        serviceArea={serviceArea}
        photos={photos}
        alreadyCompleted={alreadyCompleted}
        homePrefecture={state.profile.prefecture}
        {...(alreadyCompleted &&
        typeof step === "string" &&
        (step === "photos" || step === "partner-area" || findQuestion(step))
          ? { start: step }
          : {})}
      />
    </div>
  );
}

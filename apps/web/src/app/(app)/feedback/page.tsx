import type { Metadata } from "next";
import { PATHS } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = { title: "ご意見を送る" };

/** ご意見を送る（β版の声。設計判断 94）。返信が要るときは、お問い合わせへ */
export default async function FeedbackPage() {
  await requirePageAccess(PATHS.feedback);
  return (
    <div className="space-y-6">
      <PageTitle
        title="ご意見を送る"
        lead="使いにくいところ、ほしい機能、あなたのAIについてなど、気づいたことを教えてください。運営が読み、Sakini をよくするのに使います。返信はしません（返信が必要なときは、お問い合わせからどうぞ）。"
      />
      <FeedbackForm />
    </div>
  );
}

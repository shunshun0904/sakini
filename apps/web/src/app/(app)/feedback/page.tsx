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
      <PageTitle title="ご意見を送る" lead="気づいたことを、気軽にどうぞ（返信はしません）。" />
      <FeedbackForm />
    </div>
  );
}

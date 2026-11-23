import type { Metadata } from "next";
import { PATHS } from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "同意" };

export default async function ConsentPage() {
  const { state } = await requirePageAccess(PATHS.consent);
  const isRenewal = state.profile.consented_at !== null;

  return (
    <div>
      <OnboardingSteps current="consent" />
      <PageTitle
        title={isRenewal ? "規約が改定されました" : "はじめに、ご確認ください"}
        lead="サキニでは、「あなたのAI」があなたの代わりにお相手のAIと先に会話します。次の内容を確認し、すべてに同意してください。"
      />
      <ConsentForm />
    </div>
  );
}

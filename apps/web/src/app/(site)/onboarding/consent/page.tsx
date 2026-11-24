import type { Metadata } from "next";
import { cookies } from "next/headers";
import { PATHS, REFERRAL_COOKIE, normalizeReferralCode } from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "同意" };

export default async function ConsentPage() {
  const { state } = await requirePageAccess(PATHS.consent);
  const isRenewal = state.profile.consented_at !== null;
  const inviteCode = normalizeReferralCode((await cookies()).get(REFERRAL_COOKIE)?.value);

  return (
    <div>
      <OnboardingSteps current="consent" />
      <PageTitle
        title={isRenewal ? "規約が改定されました" : "はじめに、ご確認ください"}
        lead="Sakiniでは、「あなたのAI」があなたの代わりにお相手のAIと先に会話します。次の内容を確認し、すべてに同意してください。"
      />
      <ConsentForm showInvite={!isRenewal} initialInviteCode={inviteCode ?? ""} />
    </div>
  );
}

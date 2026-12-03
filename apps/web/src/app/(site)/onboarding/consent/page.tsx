import type { Metadata } from "next";
import { cookies } from "next/headers";
import { PATHS, REFERRAL_COOKIE, isConsentRenewal, normalizeReferralCode } from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "同意" };

export default async function ConsentPage() {
  // いまの規約に同意済みの人は、requirePageAccess が次の画面へ移す（設計判断 175）
  const { state } = await requirePageAccess(PATHS.consent);
  const isRenewal = isConsentRenewal(state.profile);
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

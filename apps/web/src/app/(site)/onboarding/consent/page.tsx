import type { Metadata } from "next";
import { cookies } from "next/headers";
import {
  PATHS,
  REFERRAL_COOKIE,
  TERMS_CHANGE_SUMMARY,
  isConsentRenewal,
  normalizeReferralCode,
  previousLoginToWarn,
} from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { OtherAccountNotice } from "@/components/other-account-notice";
import { Alert } from "@/components/ui/alert";
import { PageTitle } from "@/components/ui/card";
import { readLastLogin } from "@/lib/last-login";
import { enabledOAuthProviders } from "@/lib/oauth-login";
import { requirePageAccess } from "@/lib/onboarding";
import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "同意" };

export default async function ConsentPage() {
  // いまの規約に同意済みの人は、requirePageAccess が次の画面へ移す（設計判断 175）
  const { state } = await requirePageAccess(PATHS.consent);
  const isRenewal = isConsentRenewal(state.profile);
  const cookieStore = await cookies();
  const inviteCode = normalizeReferralCode(cookieStore.get(REFERRAL_COOKIE)?.value);
  // 前回と違う方法でログインして、新しいアカウントの登録を始めたときの注意（規約の改定の同意では出さない。設計判断 216）
  const previousLogin = isRenewal
    ? null
    : previousLoginToWarn(readLastLogin(cookieStore), enabledOAuthProviders());

  return (
    <div>
      <OnboardingSteps current="consent" />
      <PageTitle
        title={isRenewal ? "規約が改定されました" : "はじめに、ご確認ください"}
        lead="Sakiniでは、「あなたのAI」があなたの代わりにお相手のAIと先に会話します。次の内容を確認し、すべてに同意してください。"
      />
      {isRenewal ? (
        <div className="mb-4">
          <Alert tone="info">今回の主な変更：{TERMS_CHANGE_SUMMARY}</Alert>
        </div>
      ) : null}
      {previousLogin ? (
        <div className="mb-4">
          <OtherAccountNotice previous={previousLogin} />
        </div>
      ) : null}
      <ConsentForm showInvite={!isRenewal} initialInviteCode={inviteCode ?? ""} />
    </div>
  );
}

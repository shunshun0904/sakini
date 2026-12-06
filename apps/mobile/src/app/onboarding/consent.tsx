import { ApiError } from "@sakini/api-client";
import {
  ALL_AGREEMENTS,
  PATHS,
  isConsentRenewal,
  previousLoginToWarn,
  type SignupAttribution,
} from "@sakini/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ConsentView, type ConsentError } from "@/components/consent-view";
import { OtherAccountNotice } from "@/components/last-login";
import { RegistrationFrame } from "@/components/registration-frame";
import { installAttribution } from "@/lib/install-attribution";
import { inviteCodes } from "@/lib/invite-code";
import { lastLogins, useLastLogin } from "@/lib/last-login";
import { oauthSignInProviders } from "@/lib/oauth-sign-in";
import { routeAfterStep } from "@/lib/onboarding";
import { useServices } from "@/lib/services";
import { signOutToPreviousLogin } from "@/lib/sign-out";
import { forgetTermsVersion } from "@/lib/terms-version";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";
import { openWebPage } from "@/lib/web";

/** 同意の画面を開いている間に規約が改定され、送った版が古かったときの案内 */
const TERMS_UPDATED_NOTICE = "規約が改定されました。内容を確かめて、もう一度同意してください。";

async function loadConsent({ state }: RegistrationContext) {
  // いまの規約に同意済みの人は、useRegistrationScreen が次の画面へ移す（設計判断 175）
  const isRenewal = isConsentRenewal(state.profile, state.termsVersion);
  return {
    isRenewal,
    // 同意のときに送る版（サーバーから読んだ、いまの規約の版。設計判断 175）
    termsVersion: state.termsVersion,
    // 招待リンクでアプリを開いていたら、そのコードを入れておく（設計判断 99）
    inviteCode: isRenewal ? "" : await inviteCodes.read(),
    // はじめての同意（登録）なら、Google Play の参照元から広告などの来た元を読んでおく。
    // 送るのは同意したときだけ（設計判断 130）
    attribution: isRenewal ? undefined : await installAttribution(),
  };
}

/**
 * 同意（Web の /onboarding/consent と同じ）。規約が改定されたときも、ここで同意し直す。
 * はじめての同意（登録）で、前回この端末で別の方法でログインしていたら、前のアカウントへ戻る道を出す。
 * 同意したら、このアカウントで続けると決まったので、前の方法を忘れる（設計判断 216）
 */
export default function ConsentScreen() {
  const router = useRouter();
  const { supabase, api, config } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.consent, loadConsent);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const previousLogin = previousLoginToWarn(useLastLogin(), oauthSignInProviders(config));

  async function submit(
    inviteCode: string,
    termsVersion: string,
    attribution: SignupAttribution | undefined,
  ): Promise<ConsentError | null> {
    try {
      const response = await api.consent({
        ...(inviteCode ? { inviteCode } : {}),
        ...(attribution ? { attribution } : {}),
        termsVersion,
        agreements: ALL_AGREEMENTS,
      });
      void inviteCodes.forget();
      void lastLogins.settle();
      router.replace(routeAfterStep(response.next));
      return null;
    } catch (e) {
      if (e instanceof ApiError && e.details?.inviteCode)
        return { inviteCode: e.details.inviteCode };
      if (e instanceof ApiError && e.details?.termsVersion) {
        // 覚えていた版が古い（開いている間に改定された）。版を読み直して、同意の画面を出し直す
        forgetTermsVersion();
        setNotice(TERMS_UPDATED_NOTICE);
        void reload();
        return null;
      }
      return { message: e instanceof ApiError ? e.message : "保存できませんでした。" };
    }
  }

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) => (
        <ConsentView
          isRenewal={data.isRenewal}
          initialInviteCode={data.inviteCode}
          {...(notice ? { notice } : {})}
          warning={
            !data.isRenewal && previousLogin ? (
              <OtherAccountNotice
                previous={previousLogin}
                onSwitchBack={() => signOutToPreviousLogin(supabase, api)}
              />
            ) : null
          }
          onOpenPage={(page) => void openWebPage(config.webUrl, page)}
          onSubmit={(inviteCode) => submit(inviteCode, data.termsVersion, data.attribution)}
        />
      )}
    </RegistrationFrame>
  );
}

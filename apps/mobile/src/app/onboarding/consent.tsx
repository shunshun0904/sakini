import { ApiError } from "@sakini/api-client";
import { ALL_AGREEMENTS, PATHS, TERMS_VERSION, type SignupAttribution } from "@sakini/shared";
import { useRouter } from "expo-router";
import { ConsentView, type ConsentError } from "@/components/consent-view";
import { RegistrationFrame } from "@/components/registration-frame";
import { installAttribution } from "@/lib/install-attribution";
import { inviteCodes } from "@/lib/invite-code";
import { routeAfterStep } from "@/lib/onboarding";
import { useServices } from "@/lib/services";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";
import { openWebPage } from "@/lib/web";

async function loadConsent({ state }: RegistrationContext) {
  const isRenewal = state.profile.consented_at !== null;
  return {
    isRenewal,
    // 招待リンクでアプリを開いていたら、そのコードを入れておく（設計判断 99）
    inviteCode: isRenewal ? "" : await inviteCodes.read(),
    // はじめての同意（登録）なら、Google Play の参照元から広告などの来た元を読んでおく。
    // 送るのは同意したときだけ（設計判断 130）
    attribution: isRenewal ? undefined : await installAttribution(),
  };
}

/** 同意（Web の /onboarding/consent と同じ）。規約が改定されたときも、ここで同意し直す */
export default function ConsentScreen() {
  const router = useRouter();
  const { api, config } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.consent, loadConsent);

  async function submit(
    inviteCode: string,
    attribution: SignupAttribution | undefined,
  ): Promise<ConsentError | null> {
    try {
      const response = await api.consent({
        ...(inviteCode ? { inviteCode } : {}),
        ...(attribution ? { attribution } : {}),
        termsVersion: TERMS_VERSION,
        agreements: ALL_AGREEMENTS,
      });
      void inviteCodes.forget();
      router.replace(routeAfterStep(response.next));
      return null;
    } catch (e) {
      if (e instanceof ApiError && e.details?.inviteCode)
        return { inviteCode: e.details.inviteCode };
      return { message: e instanceof ApiError ? e.message : "保存できませんでした。" };
    }
  }

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) => (
        <ConsentView
          isRenewal={data.isRenewal}
          initialInviteCode={data.inviteCode}
          onOpenPage={(page) => void openWebPage(config.webUrl, page)}
          onSubmit={(inviteCode) => submit(inviteCode, data.attribution)}
        />
      )}
    </RegistrationFrame>
  );
}

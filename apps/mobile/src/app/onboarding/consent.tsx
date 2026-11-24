import { ApiError } from "@sakini/api-client";
import { PATHS, TERMS_VERSION } from "@sakini/shared";
import { useRouter } from "expo-router";
import { ConsentView, type ConsentError } from "@/components/consent-view";
import { RegistrationFrame } from "@/components/registration-frame";
import { routeAfterStep } from "@/lib/onboarding";
import { useServices } from "@/lib/services";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";
import { openWebPage } from "@/lib/web";

async function loadConsent({ state }: RegistrationContext) {
  return { isRenewal: state.profile.consented_at !== null };
}

/** 同意（Web の /onboarding/consent と同じ）。規約が改定されたときも、ここで同意し直す */
export default function ConsentScreen() {
  const router = useRouter();
  const { api, config } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.consent, loadConsent);

  async function submit(inviteCode: string): Promise<ConsentError | null> {
    try {
      const response = await api.consent({
        ...(inviteCode ? { inviteCode } : {}),
        termsVersion: TERMS_VERSION,
        agreements: {
          terms: true,
          privacy: true,
          ai_proxy_conversation: true,
          conversation_log_sharing: true,
          llm_data_transfer: true,
        },
      });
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
          onOpenPage={(page) => void openWebPage(config.webUrl, page)}
          onSubmit={submit}
        />
      )}
    </RegistrationFrame>
  );
}

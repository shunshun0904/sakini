import { PATHS } from "@sakini/shared";
import { useRouter } from "expo-router";
import { Linking } from "react-native";
import { AgeBlockedView, AgeFormView, AgeStatusView } from "@/components/age-view";
import { RegistrationFrame } from "@/components/registration-frame";
import { chooseFromLibrary, takePhoto } from "@/lib/images";
import { routeAfterStep } from "@/lib/onboarding";
import { loadAgeData, submitAgeVerification, type AgeSubmission } from "@/lib/registration";
import { useServices } from "@/lib/services";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";
import { openWebPage } from "@/lib/web";

async function loadAge({ supabase, userId, state }: RegistrationContext) {
  return loadAgeData(supabase, userId, state);
}

/**
 * 年齢確認（Web の /onboarding/age と同じ）。申請の前は書類・生年月日・自撮りのフォーム、
 * 申請したあとは審査の状況を出す
 */
export default function AgeScreen() {
  const router = useRouter();
  const { supabase, api, config } = useServices();
  const { result, reload, userId } = useRegistrationScreen(PATHS.age, loadAge);

  async function submit(submission: AgeSubmission): Promise<string | null> {
    if (!userId) return "ログインし直してください。";
    const outcome = await submitAgeVerification({ supabase, api, userId, submission });
    if (!outcome.ok) return outcome.message;
    router.replace(routeAfterStep(outcome.next));
    return null;
  }

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) =>
        data.kind === "blocked" ? (
          <AgeBlockedView
            rejectReason={data.rejectReason}
            onOpenContact={() => void openWebPage(config.webUrl, PATHS.contact)}
          />
        ) : data.kind === "form" ? (
          <AgeFormView
            pose={data.pose}
            initialBirthDate={data.birthDate}
            rejectReason={data.rejectReason}
            reverification={data.reverification}
            agentReady={data.agentReady}
            onPickDocument={(source) =>
              source === "camera" ? takePhoto("back") : chooseFromLibrary()
            }
            onTakeSelfie={() => takePhoto("front")}
            onOpenSettings={() => void Linking.openSettings()}
            onSubmit={submit}
          />
        ) : (
          <AgeStatusView
            approved={data.approved}
            reverification={data.reverification}
            latest={data.latest}
            next={data.next}
            // 年齢確認の審査待ちだけが残っているときは、ホームで待ってもらう
            onNext={() => router.replace(data.next === PATHS.age ? "/" : routeAfterStep(data.next))}
          />
        )
      }
    </RegistrationFrame>
  );
}

import { ApiError } from "@sakini/api-client";
import { PATHS, type PrefectureCode } from "@sakini/shared";
import { useRouter } from "expo-router";
import { AreaView } from "@/components/area-view";
import { RegistrationFrame } from "@/components/registration-frame";
import { routeAfterStep } from "@/lib/onboarding";
import { loadServiceArea } from "@/lib/registration";
import { useServices } from "@/lib/services";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";

async function loadArea({ supabase, state }: RegistrationContext) {
  return { initial: state.profile.prefecture, serviceArea: await loadServiceArea(supabase) };
}

/** お住まいの都道府県（Web の /onboarding/area と同じ）。提供エリアの外なら待機リストに入り、ホームで知らせる */
export default function AreaScreen() {
  const router = useRouter();
  const { api } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.area, loadArea);

  async function submit(prefecture: PrefectureCode): Promise<string | null> {
    try {
      const response = await api.setArea({ prefecture });
      router.replace(routeAfterStep(response.next));
      return null;
    } catch (e) {
      return e instanceof ApiError ? e.message : "保存できませんでした。";
    }
  }

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) => (
        <AreaView initial={data.initial} serviceArea={data.serviceArea} onSubmit={submit} />
      )}
    </RegistrationFrame>
  );
}

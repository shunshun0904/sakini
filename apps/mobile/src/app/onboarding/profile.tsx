import { ApiError } from "@sakini/api-client";
import { AGENT_LIMIT_TEXT, PATHS } from "@sakini/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Alert, Linking } from "react-native";
import { QuestionnaireView, type SaveResult } from "@/components/questionnaire-view";
import { RegistrationFrame } from "@/components/registration-frame";
import { chooseFromLibrary, takePhoto } from "@/lib/images";
import { routeAfterStep } from "@/lib/onboarding";
import { addPhoto, loadProfileData, makeFirstPhoto, removePhoto } from "@/lib/profile";
import { useServices } from "@/lib/services";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";

async function loadProfile({ supabase, userId, state }: RegistrationContext) {
  return loadProfileData(supabase, userId, state);
}

/**
 * 質問票と写真（Web の /onboarding/profile と同じ）。登録のあとの直しにも使う。
 * 設定の「写真の追加・削除」からは、写真の段から始める（?step=photos）
 */
export default function ProfileScreen() {
  const router = useRouter();
  const { supabase, api } = useServices();
  const { step } = useLocalSearchParams<{ step?: string }>();
  const { result, reload, userId } = useRegistrationScreen(PATHS.profile, loadProfile);

  async function save(answers: Record<string, unknown>): Promise<SaveResult> {
    try {
      const response = await api.saveQuestionnaire({ answers });
      return { ok: true, next: response.next };
    } catch (e) {
      if (e instanceof ApiError) {
        return { ok: false, message: e.message, ...(e.details ? { fieldErrors: e.details } : {}) };
      }
      return { ok: false, message: "保存できませんでした。" };
    }
  }

  /** 保存した条件に合う人数（少なければ null。数えられなければ出さない。設計判断 136） */
  async function countMatches(): Promise<number | null> {
    const response = await api.getMatchingCount();
    return response.count;
  }

  async function finish(alreadyCompleted: boolean, next: string) {
    if (alreadyCompleted) {
      const goBack = () => {
        if (router.canGoBack()) router.back();
        else router.replace("/");
      };
      // 直したときは、あなたのAIを作り直す（変わっていなければ何もしない）。
      // 失敗しても、日次バッチが会話の前に作り直すので、画面は先へ進める。
      // すぐの作り直しが1日の上限に当たったときは、夜の処理で反映することを伝えてから戻る（設計判断 153）
      try {
        const result = await api.refreshAgent();
        if (result.deferred) {
          Alert.alert("あなたのAIへの反映", AGENT_LIMIT_TEXT.deferred, [
            { text: "OK", onPress: goBack },
          ]);
          return;
        }
      } catch {
        // 日次バッチに任せる
      }
      goBack();
      return;
    }
    router.replace(next === PATHS.profile ? "/" : routeAfterStep(next));
  }

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) => (
        <QuestionnaireView
          initialAnswers={data.answers}
          serviceArea={data.serviceArea}
          homePrefecture={data.homePrefecture}
          alreadyCompleted={data.alreadyCompleted}
          // 途中から始めるのは、登録のあとの直しのときだけ（Web と同じ）
          {...(data.alreadyCompleted && typeof step === "string" ? { start: step } : {})}
          photos={data.photos}
          onSave={save}
          onCountMatches={countMatches}
          onPickPhoto={(source) => (source === "camera" ? takePhoto("back") : chooseFromLibrary())}
          onUploadPhoto={async (uri, current) =>
            userId
              ? addPhoto(supabase, userId, uri, current)
              : { ok: false, message: "ログインし直してください。" }
          }
          onMakeFirstPhoto={(photo) => makeFirstPhoto(supabase, photo.id)}
          onRemovePhoto={(photo) => removePhoto(supabase, photo)}
          onOpenSettings={() => void Linking.openSettings()}
          onFinish={(next) => finish(data.alreadyCompleted, next)}
        />
      )}
    </RegistrationFrame>
  );
}

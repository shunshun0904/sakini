import { AI_PROMISE_TEXT } from "@sakini/shared";
import { useRouter } from "expo-router";
import { AiPromiseView } from "@/components/ai-promise-view";
import { BackLink, Screen, Title } from "@/components/ui";

/** あなたのAIの約束（Web の /promise と同じ文言。設計判断 250）。あなたのAIの画面と設定から開く */
export default function AiPromiseScreen() {
  const router = useRouter();

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/settings");
  }

  return (
    <Screen>
      <BackLink label="戻る" onPress={back} />
      <Title title={AI_PROMISE_TEXT.title} lead={AI_PROMISE_TEXT.lead} />
      <AiPromiseView />
    </Screen>
  );
}

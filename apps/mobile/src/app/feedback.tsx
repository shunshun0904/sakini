import { useRouter } from "expo-router";
import { FeedbackView } from "@/components/feedback-view";
import { BackLink, Screen, Title } from "@/components/ui";
import { useServices } from "@/lib/services";

/** ご意見を送る（Web の /feedback と同じ。β版の声。設計判断 94） */
export default function FeedbackScreen() {
  const router = useRouter();
  const { api } = useServices();

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  return (
    <Screen>
      <BackLink label="ホーム" onPress={back} />
      <Title
        title="ご意見を送る"
        lead="使いにくいところ、ほしい機能、あなたのAIについてなど、気づいたことを教えてください。運営が読み、Sakini をよくするのに使います。返信はしません（返信が必要なときは、設定のお問い合わせからどうぞ）。"
      />
      <FeedbackView
        onSend={async (body) => {
          await api.sendFeedback(body);
        }}
        onDone={back}
      />
    </Screen>
  );
}

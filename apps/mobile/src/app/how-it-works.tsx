import { useRouter } from "expo-router";
import { HowItWorksView } from "@/components/how-it-works-view";
import { BackLink, Brand, Screen } from "@/components/ui";

/**
 * マッチングまでの流れ（ログインの前に開く。Web のトップの節と同じ文言と絵。設計判断 221）。
 * ログインの画面の入口から開き、戻ると登録・ログインの画面に戻る
 */
export default function HowItWorksScreen() {
  const router = useRouter();

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/login");
  }

  return (
    <Screen>
      <BackLink label="登録・ログイン" onPress={back} />
      <Brand />
      <HowItWorksView onDone={back} />
    </Screen>
  );
}

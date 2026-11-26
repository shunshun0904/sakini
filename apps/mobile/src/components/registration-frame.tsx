import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { ActivityIndicator } from "react-native";
import type { ScreenResult } from "@/lib/use-registration";
import { useColors } from "@/theme";
import { BackLink, Button, Notice, Screen } from "./ui";

/**
 * 登録の手続きの画面の外枠：ホームへ戻るリンク、読み込み中、読み込めなかったときの案内。
 * 読めたら children にデータを渡して中身を描く
 */
export function RegistrationFrame<T>({
  result,
  onReload,
  children,
}: {
  result: ScreenResult<T>;
  onReload: () => void;
  children: (data: T) => ReactNode;
}) {
  const colors = useColors();
  const router = useRouter();

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  return (
    <Screen>
      <BackLink label="ホーム" onPress={back} />
      {result.status === "loading" ? <ActivityIndicator color={colors.brand} /> : null}
      {result.status === "error" ? (
        <>
          <Notice tone="danger" title="読み込めませんでした">
            電波の良いところで、もう一度お試しください。
          </Notice>
          <Button variant="secondary" onPress={onReload}>
            読み込み直す
          </Button>
        </>
      ) : null}
      {result.status === "ready" ? children(result.data) : null}
    </Screen>
  );
}

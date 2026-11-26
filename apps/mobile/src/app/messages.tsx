import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator } from "react-native";
import { MessageListView } from "@/components/message-list-view";
import { BackLink, Button, Notice, Screen, Title } from "@/components/ui";
import { loadMatchList, type MatchList } from "@/lib/messages";
import { useServices } from "@/lib/services";
import type { AppSupabase } from "@/lib/supabase";
import { useColors } from "@/theme";

type Result = { status: "ready"; data: MatchList } | { status: "error" };

async function fetchList(supabase: AppSupabase): Promise<Result> {
  try {
    return { status: "ready", data: await loadMatchList(supabase) };
  } catch {
    return { status: "error" };
  }
}

/** メッセージ一覧（Web の /messages）。やり取りから戻ると読み直す（未読の数が変わるため） */
export default function MessagesScreen() {
  const colors = useColors();
  const router = useRouter();
  const { supabase } = useServices();
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void fetchList(supabase).then((next) => {
        if (active) setResult(next);
      });
      return () => {
        active = false;
      };
    }, [supabase]),
  );

  async function refresh() {
    setRefreshing(true);
    setResult(await fetchList(supabase));
    setRefreshing(false);
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  return (
    <Screen refreshing={refreshing} onRefresh={() => void refresh()}>
      <BackLink label="ホーム" onPress={back} />
      <Title title="メッセージ" />
      {result === null ? <ActivityIndicator color={colors.brand} /> : null}
      {result?.status === "error" ? (
        <>
          <Notice tone="danger" title="読み込めませんでした">
            電波の良いところで、もう一度お試しください。
          </Notice>
          <Button variant="secondary" onPress={() => void refresh()}>
            読み込み直す
          </Button>
        </>
      ) : null}
      {result?.status === "ready" ? (
        <MessageListView
          data={result.data}
          onOpen={(matchId) =>
            router.push({ pathname: "/messages/[matchId]", params: { matchId } })
          }
        />
      ) : null}
    </Screen>
  );
}

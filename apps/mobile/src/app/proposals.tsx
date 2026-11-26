import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator } from "react-native";
import { ProposalListView } from "@/components/proposal-list-view";
import { BackLink, Button, Notice, Screen, Title } from "@/components/ui";
import { loadProposalList, type ProposalList } from "@/lib/proposals";
import { useServices } from "@/lib/services";
import type { AppSupabase } from "@/lib/supabase";
import { useColors } from "@/theme";

type Result = { status: "ready"; data: ProposalList } | { status: "error" };

async function fetchList(supabase: AppSupabase): Promise<Result> {
  try {
    return { status: "ready", data: await loadProposalList(supabase) };
  } catch {
    return { status: "error" };
  }
}

/** お相手：AIマッチングしたお相手の一覧（Web の /proposals）。返事をして戻ると読み直す */
export default function ProposalsScreen() {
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
      <Title
        title="お相手"
        lead="AIマッチングしたお相手です。お互いに「いいね」すると本マッチングです。"
      />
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
        <ProposalListView
          data={result.data}
          onOpen={(item) =>
            // 本マッチングしたお相手は、やり取りを開く（Web と同じ）
            (item.view === "matched" || item.view === "ended") && item.matchId
              ? router.push({ pathname: "/messages/[matchId]", params: { matchId: item.matchId } })
              : router.push({ pathname: "/proposals/[id]", params: { id: item.id } })
          }
        />
      ) : null}
    </Screen>
  );
}

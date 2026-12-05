import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator } from "react-native";
import { PROPOSAL_LIST_TEXT } from "@sakini/shared";
import { ProposalListView } from "@/components/proposal-list-view";
import { Button, Notice, Screen, Title } from "@/components/ui";
import { loadProposalList, type ProposalList } from "@/lib/proposals";
import { useServices, useSession } from "@/lib/services";
import type { AppSupabase } from "@/lib/supabase";
import { useColors } from "@/theme";

type Result = { status: "ready"; data: ProposalList } | { status: "error" };

async function fetchList(supabase: AppSupabase, userId: string): Promise<Result> {
  try {
    return { status: "ready", data: await loadProposalList(supabase, userId) };
  } catch {
    return { status: "error" };
  }
}

/**
 * お相手：AIマッチングしたお相手の一覧（Web の /proposals）。返事をして戻ると読み直す。
 * AI どうしの会話は毎日少しずつ届くので、開くたびに読み直す（設計判断 197）
 */
export default function ProposalsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { supabase } = useServices();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let active = true;
      void fetchList(supabase, userId).then((next) => {
        if (active) setResult(next);
      });
      return () => {
        active = false;
      };
    }, [supabase, userId]),
  );

  async function refresh() {
    if (!userId) return;
    setRefreshing(true);
    setResult(await fetchList(supabase, userId));
    setRefreshing(false);
  }

  return (
    <Screen refreshing={refreshing} onRefresh={() => void refresh()}>
      <Title title="お相手" lead={PROPOSAL_LIST_TEXT.lead} />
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

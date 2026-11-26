import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import { ProposalDetailView } from "@/components/proposal-detail-view";
import { RespondActions } from "@/components/respond-actions";
import { BackLink, Button, Notice, Screen } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { loadProposalDetail, type ProposalDetail } from "@/lib/proposals";
import { useServices, useSession } from "@/lib/services";
import { useColors } from "@/theme";

type Result =
  { status: "ready"; data: ProposalDetail } | { status: "missing" } | { status: "error" };

/** お相手のプロフィール（Web の /proposals/[id]）。いいね／見送る、通報・ブロック */
export default function ProposalScreen() {
  const colors = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const proposalId = typeof params.id === "string" ? params.id : "";
  const { supabase, api } = useServices();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchDetail = useCallback(async (): Promise<Result | null> => {
    if (!userId) return null;
    try {
      const data = await loadProposalDetail(supabase, userId, proposalId);
      return data ? { status: "ready", data } : { status: "missing" };
    } catch {
      return { status: "error" };
    }
  }, [supabase, userId, proposalId]);

  useEffect(() => {
    let active = true;
    void fetchDetail().then((next) => {
      if (active && next) setResult(next);
    });
    return () => {
      active = false;
    };
  }, [fetchDetail]);

  async function refresh() {
    setRefreshing(true);
    const next = await fetchDetail();
    if (next) setResult(next);
    setRefreshing(false);
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/proposals");
  }

  function openChat(matchId: string) {
    router.push({ pathname: "/messages/[matchId]", params: { matchId } });
  }

  const data = result?.status === "ready" ? result.data : null;
  const footer =
    data && data.view === "awaiting_you" ? (
      <RespondActions
        counterpartName={data.name}
        counterpartPhotoUrl={data.photoUrls[0] ?? null}
        myName={data.myName}
        myPhotoUrl={data.myPhotoUrl}
        expiresLabel={formatDateTime(data.expiresAt)}
        onRespond={(decision, likenessRating) =>
          api.respondToProposal(data.id, { decision, likenessRating })
        }
        onDone={() => void refresh()}
        onOpenChat={openChat}
      />
    ) : undefined;

  return (
    <Screen refreshing={refreshing} onRefresh={() => void refresh()} footer={footer}>
      <BackLink label="お相手" onPress={back} />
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
      {result?.status === "missing" ? (
        <Notice tone="warn" title="このお相手は表示できません">
          お相手の一覧から、もう一度開いてください。
        </Notice>
      ) : null}
      {data ? (
        <ProposalDetailView
          data={data}
          onReport={async (input) => {
            await api.report({
              reportedId: data.counterpartId,
              ...(data.matchId ? { matchId: data.matchId } : {}),
              ...input,
            });
          }}
          onReportAi={async (request) => {
            await api.reportAiContent(request);
          }}
          onBlock={async () => {
            await api.block({ blockedId: data.counterpartId });
          }}
          onOpenChat={openChat}
        />
      ) : null}
    </Screen>
  );
}

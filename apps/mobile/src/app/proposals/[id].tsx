import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AiChatResponse } from "@sakini/shared";
import type { AiChatActions } from "@/components/ai-chat-talk";
import { ProposalDetailView } from "@/components/proposal-detail-view";
import { RespondActions } from "@/components/respond-actions";
import { LoadingShape } from "@/components/loading-shape";
import { BackLink, Button, Notice, Screen } from "@/components/ui";
import { loadProposalDetail, type ProposalDetail } from "@/lib/proposals";
import { useServices, useSession } from "@/lib/services";

type Result =
  { status: "ready"; data: ProposalDetail } | { status: "missing" } | { status: "error" };

/** 画面に出すもの（プロフィールと、AIとの会話。AIとの会話は読めなければ null で、欄を出さない） */
type Loaded = { result: Result; aiChat: AiChatResponse | null };

/**
 * お相手のプロフィール（Web の /proposals/[id]）。いいね／見送る、AIとの会話、通報・ブロック。
 * AI どうしの会話は毎日少しずつ届くので、引っぱって読み直せる（設計判断 197）
 */
export default function ProposalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const proposalId = typeof params.id === "string" ? params.id : "";
  const { supabase, api } = useServices();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [result, setResult] = useState<Result | null>(null);
  const [aiChat, setAiChat] = useState<AiChatResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchDetail = useCallback(async (): Promise<Loaded | null> => {
    if (!userId) return null;
    const [next, chat] = await Promise.all([
      loadProposalDetail(supabase, userId, proposalId).then(
        (data): Result => (data ? { status: "ready", data } : { status: "missing" }),
        (): Result => ({ status: "error" }),
      ),
      // AIとの会話（設計判断 190）。読めなくても、ほかの内容は出す
      api.aiChat.get(proposalId).catch(() => null),
    ]);
    return { result: next, aiChat: chat };
  }, [supabase, api, userId, proposalId]);

  // プロフィールと AIとの会話は、同じときに入れ替える（返事のあとに、話せるかも一緒に変わる）
  const apply = useCallback((loaded: Loaded) => {
    setResult(loaded.result);
    setAiChat(loaded.aiChat);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchDetail().then((next) => {
      if (active && next) apply(next);
    });
    return () => {
      active = false;
    };
  }, [fetchDetail, apply]);

  // 開いたまま待っていれば、次の発言が届いたときに読み直す（Web の RefreshAt と同じ。設計判断 242）
  const nextAt = result?.status === "ready" ? result.data.talkNextAt : null;
  useEffect(() => {
    if (!nextAt) return;
    const wait = new Date(nextAt).getTime() + 2000 - Date.now();
    if (!Number.isFinite(wait) || wait > 24 * 60 * 60 * 1000) return;
    let active = true;
    const timer = setTimeout(
      () => {
        void fetchDetail().then((next) => {
          if (active && next) apply(next);
        });
      },
      Math.max(wait, 0),
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [nextAt, fetchDetail, apply]);

  async function refresh() {
    setRefreshing(true);
    const next = await fetchDetail();
    if (next) apply(next);
    setRefreshing(false);
  }

  // AIとの会話の操作（読み直しの間隔が延びないよう、同じ提案の間は同じものを渡す）
  const aiChatActions = useMemo<AiChatActions>(
    () => ({
      reload: () => api.aiChat.get(proposalId),
      send: (question) => api.aiChat.send(proposalId, { question }),
      setEnjoyed: (enjoyed) => api.aiChat.setEnjoyed(proposalId, { enjoyed }),
    }),
    [api, proposalId],
  );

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
        talk={data.talk}
        likesFrom={data.likesFrom}
        expiresAt={data.expiresAt}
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
      {result === null ? <LoadingShape kind="profile" /> : null}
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
          aiChat={aiChat}
          aiChatActions={aiChatActions}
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
          onVoiceRequest={async (turn, request) => {
            await api.voiceRequests.add({ sessionId: data.sessionId, turn, request });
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

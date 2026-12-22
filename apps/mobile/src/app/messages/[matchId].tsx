import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChatView } from "@/components/chat-view";
import { LoadingShape } from "@/components/loading-shape";
import { BackLink, Button, Notice } from "@/components/ui";
import { loadChat, type ChatData } from "@/lib/messages";
import { useMembershipPurchase } from "@/lib/store-billing";
import { useServices, useSession } from "@/lib/services";
import { useChatRoom } from "@/lib/use-chat-room";
import { makeStyles, space, useSideInset } from "@/theme";

type Result = { status: "ready"; data: ChatData } | { status: "missing" } | { status: "error" };

/** 本マッチング後のやり取り（Web の /messages/[matchId]）。本マッチングの当事者だけが開ける（RLS） */
export default function ChatScreen() {
  const styles = useStyles();
  // 大きい画面では、読み込みの案内をスマホの幅で中央に置く（設計判断 187）
  const inset = useSideInset();
  const router = useRouter();
  const params = useLocalSearchParams<{ matchId: string }>();
  const matchId = typeof params.matchId === "string" ? params.matchId : "";
  const { supabase } = useServices();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    loadChat(supabase, userId, matchId)
      .then((data) => {
        if (active) setResult(data ? { status: "ready", data } : { status: "missing" });
      })
      .catch(() => {
        if (active) setResult({ status: "error" });
      });
    return () => {
      active = false;
    };
  }, [supabase, userId, matchId, attempt]);

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/messages");
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {result?.status === "ready" && userId ? (
          <ChatRoom
            data={result.data}
            me={userId}
            onBack={back}
            onChanged={() => setAttempt((n) => n + 1)}
          />
        ) : (
          <View style={[styles.status, inset > 0 && { paddingHorizontal: space.xl + inset }]}>
            <BackLink label="メッセージ" onPress={back} />
            {result === null ? <LoadingShape kind="chat" /> : null}
            {result?.status === "error" ? (
              <>
                <Notice tone="danger" title="読み込めませんでした">
                  電波の良いところで、もう一度お試しください。
                </Notice>
                <Button variant="secondary" onPress={() => setAttempt((n) => n + 1)}>
                  読み込み直す
                </Button>
              </>
            ) : null}
            {result?.status === "missing" ? (
              <Notice tone="warn" title="このやり取りは表示できません">
                メッセージの一覧から、もう一度開いてください。
              </Notice>
            ) : null}
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ChatRoom({
  data,
  me,
  onBack,
  onChanged,
}: {
  data: ChatData;
  me: string;
  onBack: () => void;
  /** 本マッチングを終えたときなど、読み直す */
  onChanged: () => void;
}) {
  const router = useRouter();
  const { supabase, api } = useServices();
  const { messages, pending, hasOlder, loadOlder, outbox } = useChatRoom({
    supabase,
    api,
    matchId: data.matchId,
    me,
    initialMessages: data.messages,
    initialHasOlder: data.hasOlder,
    locked: data.locked,
    onEnded: onChanged,
  });
  // 鍵の画面の申し込み（Google Play。設計判断 106）。有料会員になったら読み直す
  const membership = useMembershipPurchase(api, data.locked, onChanged);
  const { proposalId } = data;

  return (
    <ChatView
      data={data}
      me={me}
      messages={messages}
      pending={pending}
      hasOlder={hasOlder}
      onBack={onBack}
      onOpenProfile={
        proposalId
          ? () => router.push({ pathname: "/proposals/[id]", params: { id: proposalId } })
          : null
      }
      onSend={outbox.send}
      onRetry={outbox.retry}
      onDiscard={outbox.discard}
      onLoadOlder={loadOlder}
      membership={
        membership.selected
          ? {
              plans: membership.offers.map(({ months, price }) => ({ months, price })),
              selectedMonths: membership.selected.months,
              onSelect: membership.select,
              busy: membership.busy,
              message: membership.message,
              onBuy: () => void membership.buy(),
            }
          : null
      }
      onReport={async (input) => {
        await api.report({ reportedId: data.counterpartId, matchId: data.matchId, ...input });
      }}
      onBlock={async () => {
        await api.block({ blockedId: data.counterpartId });
      }}
      onEndMatch={async () => {
        await api.endMatch(data.matchId);
        onChanged();
      }}
      onSendFeedback={async (rating, body) => {
        await api.sendFeedback({
          source: "after_match",
          matchId: data.matchId,
          rating,
          ...(rating !== null && body.trim() ? { body } : {}),
        });
      }}
    />
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.surface },
  flex: { flex: 1 },
  status: { flex: 1, gap: space.lg, padding: space.xl, backgroundColor: colors.canvas },
}));

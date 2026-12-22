import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CHAT_PAGE_SIZE, MEMBERSHIP_PRICE_LABEL, PATHS } from "@sakini/shared";
import { toReasons } from "@/lib/interests";
import { requirePageAccess } from "@/lib/onboarding";
import { avatarPhotoUrls } from "@/lib/photos";
import { CHAT_MESSAGE_COLUMNS } from "./chat-message";
import { ChatRoom } from "./chat-room";

export const metadata: Metadata = { title: "メッセージ" };

/** メッセージ詳細（設計書「画面一覧：メッセージ詳細」）。本マッチングの当事者だけが開ける（RLS） */
export default async function MatchMessagesPage(props: PageProps<"/messages/[matchId]">) {
  const { matchId } = await props.params;
  const { supabase, user, state } = await requirePageAccess(PATHS.messages, `/messages/${matchId}`);
  if (!z.uuid().safeParse(matchId).success) notFound();

  const { data: detailRows, error } = await supabase.rpc("get_match_detail", {
    p_match_id: matchId,
  });
  if (error) throw error;
  const detail = detailRows?.[0];
  if (!detail) notFound();

  const [accessResult, matchListResult] = await Promise.all([
    supabase.rpc("messaging_access"),
    supabase.rpc("list_my_matches"),
  ]);
  if (accessResult.error) throw accessResult.error;
  const locked = !(accessResult.data?.[0]?.allowed ?? false);
  const unread =
    (matchListResult.data ?? []).find((m) => m.match_id === matchId)?.unread_count ?? 0;
  const priceLabel = locked ? MEMBERSHIP_PRICE_LABEL : null;

  const [latestResult, proposalResult, judgmentResult, photos, feedbackResult] = await Promise.all([
    supabase
      .from("messages")
      .select(CHAT_MESSAGE_COLUMNS)
      .eq("match_id", matchId)
      .order("created_at", { ascending: false })
      .limit(CHAT_PAGE_SIZE),
    // お相手のプロフィール（提案の画面）へのリンクに使う、自分宛ての提案
    supabase
      .from("proposals")
      .select("id")
      .eq("session_id", detail.session_id)
      .eq("user_id", user.id)
      .maybeSingle(),
    // 自分側の判定の理由（最初のメッセージの話題のヒントに使う。RLS で自分の側だけ読める）
    supabase.from("agent_judgments").select("reasons").eq("session_id", detail.session_id),
    avatarPhotoUrls(supabase, [detail.counterpart_id]),
    // 本マッチングのあとの一言に、もう答えたか（RLS で本人の分だけ読める。設計判断 94）
    supabase
      .from("feedback")
      .select("id")
      .eq("source", "after_match")
      .eq("match_id", matchId)
      .maybeSingle(),
  ]);
  if (latestResult.error) throw latestResult.error;

  const name = detail.counterpart_name ?? "お相手";
  // やり取りが止まっているかを見る時刻（サーバーとブラウザで同じ案を描くように、ここで決めて渡す）
  const openedAt = new Date().getTime();
  return (
    <ChatRoom
      matchId={matchId}
      me={user.id}
      myName={state.profileRow.display_name ?? ""}
      counterpartId={detail.counterpart_id}
      counterpartName={name}
      counterpartPhotoUrl={photos.get(detail.counterpart_id)}
      profileHref={proposalResult.data ? `${PATHS.proposals}/${proposalResult.data.id}` : null}
      topics={toReasons(judgmentResult.data?.[0]?.reasons)}
      initialMessages={(latestResult.data ?? []).reverse()}
      initialHasOlder={(latestResult.data ?? []).length === CHAT_PAGE_SIZE}
      openedAt={openedAt}
      closed={detail.status !== "active"}
      locked={locked}
      lockedUnread={unread}
      priceLabel={priceLabel}
      askFeedback={!feedbackResult.error && !feedbackResult.data}
    />
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PATHS } from "@sakini/shared";
import { SafetyActions } from "@/components/safety-actions";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { ChatRoom } from "./chat-room";

export const metadata: Metadata = { title: "メッセージ" };

/** メッセージ詳細（設計書「画面一覧：メッセージ詳細」）。マッチの当事者だけが開ける（RLS） */
export default async function MatchMessagesPage(props: PageProps<"/messages/[matchId]">) {
  const { matchId } = await props.params;
  const { supabase, user } = await requirePageAccess(PATHS.messages, `/messages/${matchId}`);
  if (!z.uuid().safeParse(matchId).success) notFound();

  const { data: detailRows, error } = await supabase.rpc("get_match_detail", {
    p_match_id: matchId,
  });
  if (error) throw error;
  const detail = detailRows?.[0];
  if (!detail) notFound();

  const { data: latest, error: messagesError } = await supabase
    .from("messages")
    .select("id, sender_id, body, created_at")
    .eq("match_id", matchId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (messagesError) throw messagesError;

  const name = detail.counterpart_name ?? "お相手";
  return (
    <div className="space-y-6">
      <PageTitle title={`${name}さん`} />
      <ChatRoom
        matchId={matchId}
        me={user.id}
        counterpartName={name}
        initialMessages={(latest ?? []).reverse()}
        closed={detail.status !== "active"}
      />
      {detail.status === "active" ? (
        <SafetyActions
          counterpartId={detail.counterpart_id}
          counterpartName={name}
          matchId={matchId}
        />
      ) : null}
      <Link href={PATHS.messages} className="inline-block text-sm underline">
        メッセージ一覧へ戻る
      </Link>
    </div>
  );
}

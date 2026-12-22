import { z } from "zod";
import {
  CHAT_MESSAGE_COLUMNS,
  CHAT_PAGE_SIZE,
  toReasons,
  type ChatMessage,
  type Database,
} from "@sakini/shared";
import { avatarPhotoUrls } from "./photos";
import type { AppSupabase } from "./supabase";

type MatchRow = Database["public"]["Functions"]["list_my_matches"]["Returns"][number];

/** メッセージ一覧の1件（Web の apps/web/src/app/(app)/messages/page.tsx と同じ中身） */
export type MatchItem = {
  id: string;
  counterpartId: string;
  name: string;
  photoUrl: string | null;
  /** 本マッチングが終了した（ブロック・利用停止など） */
  closed: boolean;
  /** 最後のメッセージ。読む権利がないとき（有料会員でない）は null */
  lastMessage: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  unread: number;
};

export type MatchList = {
  /** まだメッセージのない、新しい本マッチング */
  fresh: MatchItem[];
  /** やりとり中・終了したお相手 */
  talks: MatchItem[];
};

function toItem(row: MatchRow, photos: Map<string, string>): MatchItem {
  return {
    id: row.match_id,
    counterpartId: row.counterpart_id,
    name: row.counterpart_name ?? "お相手",
    photoUrl: photos.get(row.counterpart_id) ?? null,
    closed: row.status !== "active",
    lastMessage: row.last_message ?? null,
    lastMessageAt: row.last_message_at ?? null,
    createdAt: row.created_at,
    unread: row.unread_count ?? 0,
  };
}

/** 本マッチングしたお相手の一覧（新しい本マッチングと、やりとり） */
export async function loadMatchList(supabase: AppSupabase): Promise<MatchList> {
  const { data, error } = await supabase.rpc("list_my_matches");
  if (error) throw error;
  const rows = data ?? [];
  const photos = await avatarPhotoUrls(
    supabase,
    rows.map((m) => m.counterpart_id),
  );
  const items = rows.map((row) => toItem(row, photos));
  return {
    fresh: items.filter((m) => !m.closed && !m.lastMessageAt),
    talks: items.filter((m) => m.lastMessageAt !== null || m.closed),
  };
}

/** やり取りの画面（Web の /messages/[matchId] と同じ中身） */
export type ChatData = {
  matchId: string;
  counterpartId: string;
  name: string;
  photoUrl: string | null;
  /** お相手のプロフィール（提案の画面）。自分宛ての提案がなければ null */
  proposalId: string | null;
  /** 「AIの感想」の相性がよさそうな点（AIどうしの会話を終えて、あなたのAIが感じたこと。最初のメッセージの話題のヒント） */
  topics: string[];
  /** 新しいほうから CHAT_PAGE_SIZE 件（古い順） */
  messages: ChatMessage[];
  /** 読んだ分より前のメッセージがありそうか */
  hasOlder: boolean;
  /** 読んだ時刻（やり取りが止まっているかを見る） */
  openedAt: number;
  closed: boolean;
  /** 読む・送る権利がない（正式公開で、女性以外の有料会員でない人）。本文の代わりに鍵の画面を出す */
  locked: boolean;
  /** 鍵の画面で知らせる、届いている件数 */
  lockedUnread: number;
  myName: string;
  /** 本マッチングのあとの一言を聞く（まだ答えていない。設計判断 94） */
  askFeedback: boolean;
};

const idSchema = z.uuid();

/** やり取りを読む。本マッチングの当事者でない・見つからないときは null（RLS で読めない） */
export async function loadChat(
  supabase: AppSupabase,
  userId: string,
  matchId: string,
): Promise<ChatData | null> {
  if (!idSchema.safeParse(matchId).success) return null;
  const { data: detailRows, error } = await supabase.rpc("get_match_detail", {
    p_match_id: matchId,
  });
  if (error) throw error;
  const detail = detailRows?.[0];
  if (!detail) return null;

  const [access, matchList, latest, proposal, judgment, photos, profile, feedback] =
    await Promise.all([
      supabase.rpc("messaging_access"),
      supabase.rpc("list_my_matches"),
      supabase
        .from("messages")
        .select(CHAT_MESSAGE_COLUMNS)
        .eq("match_id", matchId)
        .order("created_at", { ascending: false })
        .limit(CHAT_PAGE_SIZE),
      // お相手のプロフィール（提案の画面）へ移るときに使う、自分宛ての提案
      supabase
        .from("proposals")
        .select("id")
        .eq("session_id", detail.session_id)
        .eq("user_id", userId)
        .maybeSingle(),
      // 自分の側の判定の理由（RLS で自分の側だけ読める）
      supabase.from("agent_judgments").select("reasons").eq("session_id", detail.session_id),
      avatarPhotoUrls(supabase, [detail.counterpart_id]),
      supabase.from("profiles").select("display_name").eq("user_id", userId).maybeSingle(),
      // 本マッチングのあとの一言に、もう答えたか（RLS で本人の分だけ読める）
      supabase
        .from("feedback")
        .select("id")
        .eq("source", "after_match")
        .eq("match_id", matchId)
        .maybeSingle(),
    ]);
  if (access.error) throw access.error;
  if (latest.error) throw latest.error;

  return {
    matchId,
    counterpartId: detail.counterpart_id,
    name: detail.counterpart_name ?? "お相手",
    photoUrl: photos.get(detail.counterpart_id) ?? null,
    proposalId: proposal.data?.id ?? null,
    topics: toReasons(judgment.data?.[0]?.reasons),
    messages: [...(latest.data ?? [])].reverse(),
    hasOlder: (latest.data ?? []).length === CHAT_PAGE_SIZE,
    openedAt: Date.now(),
    closed: detail.status !== "active",
    locked: !(access.data?.[0]?.allowed ?? false),
    lockedUnread: (matchList.data ?? []).find((m) => m.match_id === matchId)?.unread_count ?? 0,
    myName: profile.data?.display_name?.trim() ?? "",
    // 読めなかったときは聞かない（やり取りの邪魔をしない）
    askFeedback: !feedback.error && !feedback.data,
  };
}

/**
 * やり取りを既読にする。Supabase の呼び出しは組み立てただけでは送られず、then（await）で初めて送られるので、
 * ここで待つ（呼ぶ側は結果を待たなくてよい）
 */
export async function markMatchRead(supabase: AppSupabase, matchId: string): Promise<void> {
  await supabase.rpc("mark_match_read", { p_match_id: matchId });
}

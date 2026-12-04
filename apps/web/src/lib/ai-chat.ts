import "server-only";
import {
  AI_CHAT_ERROR_TEXT,
  AI_CHAT_PENDING_MS,
  type AiChatResponse,
  type AiChatTurn,
  type AiChatUsage,
  type Database,
} from "@sakini/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/http";

/**
 * AIとの会話（設計判断 190）。提案の画面が読む会話と、質問を受け付けられなかったときの文言。
 * 会話を書くのは DB 関数（begin_ai_chat_turn など。本人のトークンで呼ぶ）とワーカーだけ。読むのも本人のトークンで、
 * 話す人は自分の質問と返事をすべて、持ち主は返事が済んだものだけを読める（RLS。運営が確かめる内容が見つかった
 * 質問は、持ち主には見せない）
 */

type Client = SupabaseClient<Database>;

/** 読む列（使ったトークンと、持ち主に見せない印は、利用者のトークンでは読めない） */
export const AI_CHAT_TURN_COLUMNS = "id, question, answer, created_at, answered_at";

/** 1つの会話から読む質問の数の上限（1日の回数の上限と提案の期限から、ふつうは届かない） */
export const AI_CHAT_TURNS_LIMIT = 200;

type TurnRow = Pick<
  Database["public"]["Tables"]["ai_chat_turns"]["Row"],
  "id" | "question" | "answer" | "created_at" | "answered_at"
>;

const PROPOSAL_NOT_FOUND = "提案が見つかりません。";

export function toAiChatTurn(row: TurnRow): AiChatTurn {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    createdAt: row.created_at,
    answeredAt: row.answered_at,
  };
}

/**
 * 画面に出す質問と返事（古い順）。返事を作っている質問のうち、3分より前から返事のないものは止まったものとして
 * 出さない（次の質問のときに DB が消す）
 */
export function visibleAiChatTurns(
  rows: readonly TurnRow[],
  now: number = Date.now(),
): AiChatTurn[] {
  return rows
    .filter((row) => row.answer !== null || now - Date.parse(row.created_at) < AI_CHAT_PENDING_MS)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
    .map(toAiChatTurn);
}

type UsageRow = Pick<
  Database["public"]["Functions"]["ai_chat_status"]["Returns"][number],
  "turns_today" | "turns_per_day" | "people_today" | "people_per_day"
>;

export function toAiChatUsage(row: UsageRow): AiChatUsage {
  return {
    turnsToday: row.turns_today,
    turnsPerDay: row.turns_per_day,
    peopleToday: row.people_today,
    peoplePerDay: row.people_per_day,
  };
}

/**
 * begin_ai_chat_turn が質問を受け付けなかったときの、利用者への返事（知らない失敗なら null。呼ぶ側がそのまま投げる）。
 * 話せない理由（運営が止めた・お相手が受け付けない設定にした・ブロック・期限切れなど）は分けて伝えない
 */
export function aiChatBeginError(error: { code?: string; hint?: string | null }): HttpError | null {
  switch (error.code) {
    case "22023":
      return new HttpError("validation_error", AI_CHAT_ERROR_TEXT.questionLength);
    case "0A000":
    case "55000":
      return new HttpError("precondition_failed", AI_CHAT_ERROR_TEXT.unavailable);
    case "P0002":
      return new HttpError("not_found", PROPOSAL_NOT_FOUND);
    case "55P03":
      return new HttpError("conflict", AI_CHAT_ERROR_TEXT.busy);
    case "54000":
      return new HttpError(
        "rate_limited",
        error.hint === "people"
          ? AI_CHAT_ERROR_TEXT.peopleLimited
          : AI_CHAT_ERROR_TEXT.turnsLimited,
      );
    case "53000":
      // 全員の分を合わせた1日のトークンの上限（日本時間の0時に戻る）
      return new HttpError("worker_unavailable", AI_CHAT_ERROR_TEXT.tokenLimited);
    default:
      return null;
  }
}

/** ワーカーが返事を作れなかったときの、利用者への返事（状態の番号ごと。ワーカーの api.py と合わせる） */
export function aiChatWorkerErrors(): Partial<Record<number, HttpError>> {
  return {
    // 返事を作れなかった（AI が断った・空だった）・もう返事がある
    409: new HttpError("conflict", AI_CHAT_ERROR_TEXT.replyFailed),
    // 質問を残したあとに話せなくなった（ブロックされたなど）
    412: new HttpError("precondition_failed", AI_CHAT_ERROR_TEXT.unavailable),
    // 質問に連絡先や URL がある
    422: new HttpError("validation_error", AI_CHAT_ERROR_TEXT.contactBlocked),
  };
}

/**
 * 提案の画面の AIとの会話：自分がお相手の AI と話した会話（talk）と、お相手が自分の AI と話した会話（received）。
 * proposalId は自分宛ての提案（ほかの人の提案なら not_found）
 */
export async function loadAiChat(
  supabase: Client,
  userId: string,
  proposalId: string,
): Promise<AiChatResponse> {
  const [statusResult, proposalResult] = await Promise.all([
    supabase.rpc("ai_chat_status", { p_proposal_id: proposalId }).single(),
    supabase
      .from("proposals")
      .select("session_id, counterpart_id")
      .eq("id", proposalId)
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  if (statusResult.error) {
    if (statusResult.error.code === "P0002") throw new HttpError("not_found", PROPOSAL_NOT_FOUND);
    throw statusResult.error;
  }
  if (proposalResult.error) throw proposalResult.error;
  if (!proposalResult.data) throw new HttpError("not_found", PROPOSAL_NOT_FOUND);
  const status = statusResult.data;
  const proposal = proposalResult.data;
  // 会話がまだないときは null（生成した型は null を含まない）
  const chatId = status.chat_id as string | null;

  const [talkResult, receivedResult] = await Promise.all([
    chatId
      ? supabase
          .from("ai_chat_turns")
          .select(AI_CHAT_TURN_COLUMNS)
          .eq("chat_id", chatId)
          .order("created_at")
          .limit(AI_CHAT_TURNS_LIMIT)
      : Promise.resolve({ data: [] as TurnRow[], error: null }),
    // お相手が、同じ AIどうしの会話から届いた提案で、自分の AI と話した会話（返事が済んだものだけ読める。RLS）
    supabase
      .from("ai_chats")
      .select(`id, ai_chat_turns(${AI_CHAT_TURN_COLUMNS})`)
      .eq("session_id", proposal.session_id)
      .eq("owner_id", userId)
      .eq("talker_id", proposal.counterpart_id)
      .maybeSingle(),
  ]);
  if (talkResult.error) throw talkResult.error;
  if (receivedResult.error) throw receivedResult.error;

  return {
    talk: {
      enabled: status.enabled,
      available: status.available,
      enjoyed: status.enjoyed,
      turns: visibleAiChatTurns(talkResult.data ?? []),
      usage: toAiChatUsage(status),
    },
    received: visibleAiChatTurns(
      (receivedResult.data?.ai_chat_turns ?? []).filter((row) => row.answer !== null),
    ).slice(-AI_CHAT_TURNS_LIMIT),
  };
}

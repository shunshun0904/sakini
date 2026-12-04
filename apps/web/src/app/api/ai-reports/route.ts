import {
  aiChatReportExcerpt,
  aiReportRequestSchema,
  conversationExcerpt,
  type OkResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";

/**
 * POST /api/ai-reports：AI が作った内容の報告（設計判断 74。Google Play の AI 生成コンテンツのポリシー）。
 *   conversation：AIどうしの会話。当事者だけが読める会話ログ（RLS）から、報告の内容を写す
 *   profile：お相手の自己紹介（AI がまとめたもの）。画面に出ていた内容と、どの提案の会話か（当事者だけ。RLS）
 *   preview・persona：サンプル会話（保存しない）と、あなたのAIの設定。画面に出ていた内容を受け取る
 *   ai_chat：AIとの会話（設計判断 190）の AI の返事。話した人と AI の持ち主が、読める会話（RLS）から写す
 * 作成は本人名義（RLS）。運営へはメールで知らせ、内容は管理画面で確かめる
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, aiReportRequestSchema);
  await enforceRateLimit(supabase, "aiReport");

  let excerpt: string;
  let sessionId: string | null = null;
  let turn: number | null = null;
  let aiChatTurnId: number | null = null;
  if (body.source === "ai_chat") {
    // 話した人は自分の質問と返事を、持ち主は返事の済んだ見せてよい会話を読める（RLS）
    const { data, error } = await supabase
      .from("ai_chat_turns")
      .select("id, question, answer")
      .eq("id", body.turnId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.answer) throw new HttpError("not_found", "報告する会話が見つかりません。");
    excerpt = aiChatReportExcerpt({ question: data.question, answer: data.answer });
    aiChatTurnId = data.id;
  } else if (body.source === "conversation") {
    let query = supabase
      .from("agent_messages")
      .select("turn, speaker, content")
      .eq("session_id", body.sessionId)
      .order("turn");
    if (body.turn !== undefined) query = query.eq("turn", body.turn);
    const { data, error } = await query;
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new HttpError("not_found", "報告する会話が見つかりません。");
    }
    excerpt = conversationExcerpt(data);
    sessionId = body.sessionId;
    turn = body.turn ?? null;
  } else {
    excerpt = body.excerpt;
    if (body.source === "profile") sessionId = body.sessionId;
  }

  // 報告の参照は運営者だけなので、挿入した行は読み返さない
  const { error } = await supabase.from("ai_content_reports").insert({
    reporter_id: user.id,
    source: body.source,
    category: body.category,
    session_id: sessionId,
    turn,
    excerpt,
    detail: body.detail || null,
    // AIとの会話のときだけ送る（列を足すマイグレーションの前でも、ほかの報告を受け付けられるように）
    ...(aiChatTurnId !== null ? { ai_chat_turn_id: aiChatTurnId } : {}),
  });
  if (error) {
    if (error.code === "42501") throw new HttpError("forbidden", "この内容は報告できません。");
    throw error;
  }

  if (serverEnv.mailOperatorTo) {
    await sendMailSafely({
      to: serverEnv.mailOperatorTo,
      subject: "【Sakini運営】AI の内容の報告がありました",
      text: [
        "AI が作った内容についての報告が届きました。管理画面で内容を確認してください。",
        "",
        `${publicEnv.siteUrl}/admin/ai-reports`,
      ].join("\n"),
    });
  }

  return jsonResponse<OkResponse>({ ok: true });
});

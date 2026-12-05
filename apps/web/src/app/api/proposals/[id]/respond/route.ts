import {
  MEMBERSHIP_PRICE_LABEL,
  PATHS,
  TALK_TEXT,
  likesOpen,
  messagingIsFree,
  proposalRespondRequestSchema,
  type ProposalRespondResponse,
} from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { publicEnv } from "@/lib/env";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { notifyUsers } from "@/lib/notifications";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getServicePhase } from "@/lib/service-phase";
import { ENTITLED_STATUSES } from "@/lib/subscription-row";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/** いいねをまだ受け付けていないときの案内（受け付け始める時刻が分からなければ、時刻を書かない） */
function likesNotOpen(likesFrom: string | null): HttpError {
  return new HttpError(
    "precondition_failed",
    likesFrom ? TALK_TEXT.likesFrom(likesFrom) : "まだ「いいね」できません。",
  );
}

/**
 * POST /api/proposals/{id}/respond：お相手への回答（いいね／見送る）と本人らしさの評価。
 * 双方が「いいね」したら本マッチングが成立し、先に答えていた相手へメールで知らせる。
 * 相手の回答は返さない（見送られたことが分からないようにする）。
 * 数晩の会話（設計判断 197）のいいねは likes_from（2晩目の朝6時）から。見送りはいつでも受け付ける。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/proposals/[id]/respond">) => {
    const { user, supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, proposalRespondRequestSchema);
    await enforceRateLimit(supabase, "proposalRespond");

    // 本人宛ての提案か（RLS 付きのクライアントで確かめる）と、利用できる状態か
    const [proposalResult, profileResult] = await Promise.all([
      supabase
        .from("proposals")
        .select("id, likes_from")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("profiles")
        .select("status, reverification_requested_at")
        .eq("user_id", user.id)
        .single(),
    ]);
    if (proposalResult.error) throw proposalResult.error;
    if (profileResult.error) throw profileResult.error;
    if (!proposalResult.data) throw new HttpError("not_found", "提案が見つかりません。");
    if (!["active", "paused"].includes(profileResult.data.status)) {
      throw new HttpError("forbidden");
    }
    // 本人確認のやり直し中は、AIマッチングをお休みする（設計判断 83）
    if (profileResult.data.reverification_requested_at) {
      throw new HttpError("forbidden", "本人確認のやり直しが済むまで、回答できません。");
    }
    // いいねは、受け付け始める時刻から（DB の respond_to_proposal も同じく止める。設計判断 197）
    const likesFrom = proposalResult.data.likes_from;
    if (body.decision === "accepted" && !likesOpen(likesFrom)) throw likesNotOpen(likesFrom);

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc("respond_to_proposal", {
      p_proposal_id: id,
      p_user_id: user.id,
      p_accept: body.decision === "accepted",
      p_likeness_rating: body.likenessRating,
    });
    if (error) {
      // 55000 は、すでに回答した提案と、いいねをまだ受け付けていない提案（hint で見分ける）
      if (error.code === "55000" && error.hint === "likes_not_open") throw likesNotOpen(likesFrom);
      if (error.code === "55000") {
        throw new HttpError("conflict", "このお相手には、すでに回答しています。");
      }
      if (error.code === "P0002") throw new HttpError("not_found", "お相手が見つかりません。");
      if (error.code === "22023") {
        throw new HttpError("validation_error", "本人らしさを選んでください。");
      }
      throw error;
    }
    const result = data?.[0];
    if (!result || result.status === "pending") throw new HttpError("internal_error");

    const matchId = result.match_id ?? null;
    if (matchId) {
      const [{ data: counterpart }, { data: subscription }, phase] = await Promise.all([
        admin.from("profiles").select("gender").eq("user_id", result.counterpart_id).maybeSingle(),
        admin
          .from("subscriptions")
          .select("status")
          .eq("user_id", result.counterpart_id)
          .maybeSingle(),
        getServicePhase(),
      ]);
      // 事前登録・β版の間は、全員がメッセージまで無料
      const needsMembership =
        phase === "live" &&
        !messagingIsFree(counterpart?.gender) &&
        !(subscription && ENTITLED_STATUSES.has(subscription.status));
      await notifyUsers(admin, [result.counterpart_id], ({ displayName }) => ({
        subject: "【Sakini】本マッチングしました！",
        text: [
          displayName ? `${displayName}さん` : "こんにちは",
          "",
          "あなたが「いいね」したお相手も、あなたに「いいね」しました。本マッチングです。",
          ...(needsMembership
            ? [
                `メッセージを読む・送るには、有料会員（${MEMBERSHIP_PRICE_LABEL}）への登録が必要です（マイページから登録できます）。`,
                `料金プラン：${publicEnv.siteUrl}${PATHS.pricing}`,
              ]
            : ["メッセージを送ってみましょう。"]),
          "",
          `${publicEnv.siteUrl}/messages/${matchId}`,
          "",
          `メールの通知は設定から止められます：${publicEnv.siteUrl}/settings`,
        ].join("\n"),
      }));
    }

    return jsonResponse<ProposalRespondResponse>({ status: result.status, matchId });
  },
);

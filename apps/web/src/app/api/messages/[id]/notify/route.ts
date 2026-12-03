import * as Sentry from "@sentry/nextjs";
import { redactError, type OkResponse } from "@sakini/shared";
import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { pushNewMessage } from "@/lib/message-push";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const idSchema = z.uuid();

/**
 * POST /api/messages/{id}/notify：送ったばかりのメッセージを、お相手の端末へすぐプッシュ通知で知らせる
 * （設計判断 178）。送った本人の画面（Web・アプリ）が、送れた直後に呼ぶ。
 * 送った本人のメッセージかどうか、知らせてよいかは DB 関数 claim_message_push が確かめる（ログインした本人の ID を渡す）。
 * お相手の端末の宛先は利用者から読めないので、secret キーのクライアントで読む（docs/service-role-usage.md）。
 * 知らせたかどうかは返さない（お相手の通知の設定を、送った人に知らせない）。応答の速さからも分からないよう、
 * 知らせるのは応答を返した後にする（after）。知らせられなかった分は、10分ごとのジョブが15分後に送る
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/messages/[id]/notify">) => {
    const { user, supabase } = await requireRequestAuth(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    if (!serverEnv.pushEnabled) return jsonResponse<OkResponse>({ ok: true });
    await enforceRateLimit(supabase, "messagePush");

    const admin = createSupabaseAdminClient();
    after(async () => {
      try {
        await pushNewMessage(admin, user.id, id, { accessToken: serverEnv.expoAccessToken });
      } catch (error) {
        // 応答はもう返したので、ここでログと Sentry に残す（記録を取れていなければ、10分ごとのジョブが送る）
        console.error("[push] instant message push failed", redactError(error));
        Sentry.captureException(error, { tags: { area: "push" } });
      }
    });
    return jsonResponse<OkResponse>({ ok: true });
  },
);

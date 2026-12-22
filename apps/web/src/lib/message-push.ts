import "server-only";
import * as Sentry from "@sentry/nextjs";
import { redactError } from "@sakini/shared";
import type { PushMessage, PushResult } from "@/lib/expo-push";
import { sendPush, type PushSettings } from "@/lib/push-settings";
import type { SupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * プッシュ通知の題・本文・アプリの中の行き先。お相手の名前と未読の数だけを書き、メッセージの中身は書かない
 * （10分ごとのジョブの文言 apps/worker/src/sakini_worker/message_notifications.py の message_push と同じ）
 */
export function messagePushContent(
  counterpartName: string | null,
  unreadCount: number,
  matchId: string,
): Omit<PushMessage, "to"> {
  const counterpart = counterpartName ? `${counterpartName}さん` : "お相手";
  return {
    title: `${counterpart}からメッセージ`,
    body: `新しいメッセージが届いています（未読 ${unreadCount}件）。`,
    url: `/messages/${matchId}`,
  };
}

export type SendPush = (
  messages: readonly PushMessage[],
  settings: PushSettings,
) => Promise<PushResult>;

/**
 * 送ったばかりのメッセージを、お相手の端末へすぐプッシュ通知で知らせる（設計判断 178。iPhone の Web は 252）。
 * 知らせてよいか（送った本人のメッセージか、送ったばかりか、お相手の設定・状態・ブロック、読んだか、
 * 読んでからもう知らせたか）は DB 関数 claim_message_push が決め、知らせた時刻を記録する。
 * どの端末にも届けられなかったら記録を戻し、10分ごとのジョブに任せる（15分読まなかったら送る）。
 * admin は service role のクライアント。senderId は、呼ぶ側がログインを確かめた本人
 */
export async function pushNewMessage(
  admin: SupabaseAdminClient,
  senderId: string,
  messageId: string,
  { settings, send = sendPush }: { settings: PushSettings; send?: SendPush },
): Promise<"pushed" | "skipped" | "failed"> {
  const { data, error } = await admin.rpc("claim_message_push", {
    p_sender_id: senderId,
    p_message_id: messageId,
  });
  if (error) throw error;
  const claim = data?.[0];
  if (!claim || claim.push_tokens.length === 0) return "skipped";

  const content = messagePushContent(
    claim.counterpart_name ?? null,
    claim.unread_count,
    claim.match_id,
  );
  const result = await send(
    claim.push_tokens.map((to) => ({ to, ...content })),
    settings,
  );

  if (result.unregistered.length > 0) {
    const { error: deleteError } = await admin.rpc("delete_push_tokens", {
      p_tokens: result.unregistered,
    });
    if (deleteError) {
      console.error("[push] failed to delete unregistered tokens", redactError(deleteError));
    }
  }
  if (result.sent > 0) return "pushed";

  // どの端末にも届けられなかった：記録を戻し、10分ごとのジョブに任せる
  const { error: releaseError } = await admin.rpc("release_message_push", {
    p_match_id: claim.match_id,
    p_recipient_id: claim.recipient_id,
    p_pushed_at: claim.pushed_at,
  });
  if (releaseError) {
    console.error("[push] failed to release a message push", redactError(releaseError));
  }
  // 端末からアプリを消していただけ（届かなくなった宛先だけ）なら、知らせるまでもない
  if (result.failed > result.unregistered.length) {
    Sentry.captureMessage("instant message push failed", {
      level: "warning",
      tags: { area: "push" },
    });
  }
  return "failed";
}

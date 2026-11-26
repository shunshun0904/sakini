import {
  PICK_STATUSES,
  isPhotoPreview,
  pickRequestSchema,
  prefectureName,
  type PickItem,
  type PickResponse,
  type PickStatus,
  type PicksResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getServicePhase } from "@/lib/service-phase";

/**
 * /api/picks：さがすで選んだお相手（設計判断 122）。
 *   POST 一覧の人を選ぶ。今夜の日次バッチで、あなたのAIがそのお相手のAIと話す（毎晩のAIマッチングとは別）。
 *        1日に選べる人数（無料は1人。日本時間の0時に戻る）は DB 関数 create_pick が数える。
 *        選ばれた人には知らせない（AIマッチングしても、選ばれたとは伝えない）
 *   GET  自分が選んだお相手（新しい順に50件）と、AI が話したか・AIマッチングしたか
 * どちらも本人（auth.uid()）の分だけを扱う DB 関数を、本人のクライアントで呼ぶ。
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, pickRequestSchema);
  await enforceRateLimit("pick", user.id);
  if ((await getServicePhase()) === "prelaunch") {
    throw new HttpError("precondition_failed", "さがすは、β版から使えます。");
  }

  const { data, error } = await supabase.rpc("create_pick", { p_target_id: body.targetId });
  if (error) {
    if (error.code === "42501") {
      throw new HttpError(
        "forbidden",
        "いまは、さがすを使えません。設定で「さがすに出る」がオンか確かめてください。",
      );
    }
    if (error.code === "P0002") {
      throw new HttpError("not_found", "このお相手は、いまは選べません。一覧を更新してください。");
    }
    if (error.code === "23505") {
      throw new HttpError("conflict", "このお相手は選んであります。今夜、AIが話します。");
    }
    if (error.code === "54000") {
      throw new HttpError(
        "precondition_failed",
        "今日選べる人数に達しました。日本時間の0時を過ぎると、また選べます。",
      );
    }
    throw error;
  }
  const created = data?.[0];
  if (!created) throw new HttpError("internal_error");
  return jsonResponse<PickResponse>({ pickId: created.pick_id, picksLeft: created.picks_left });
});

function toPickStatus(value: string): PickStatus {
  return (PICK_STATUSES as readonly string[]).includes(value) ? (value as PickStatus) : "skipped";
}

export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit("discover", user.id);

  const { data, error } = await supabase.rpc("list_my_picks");
  if (error) throw error;
  const items: PickItem[] = (data ?? []).map((row) => ({
    id: row.pick_id,
    displayName: row.display_name ?? null,
    age: row.age ?? null,
    prefecture: prefectureName(row.prefecture) ?? null,
    photo: isPhotoPreview(row.photo_preview) ? row.photo_preview : null,
    status: toPickStatus(row.status),
    createdAt: row.created_at,
    proposalId: row.proposal_id ?? null,
  }));
  return jsonResponse<PicksResponse>({ items });
});

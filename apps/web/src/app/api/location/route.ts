import {
  locationConditionRequestSchema,
  locationUpdateRequestSchema,
  type Database,
  type LocationStatus,
} from "@sakini/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * /api/location：位置情報（おおよその場所）と、お相手の距離の条件（設計判断 118。docs/location.md）。
 *   GET    今の設定（使っているか・距離の条件・最後に更新した日時）。場所（マス）は本人にも返さない
 *   PUT    場所を更新する。端末の中で丸めたマスの番号だけを受け取る（正確な座標は受け取らない）。
 *          はじめて使うときは、説明を読んだうえでの同意（agreed: true）が要る
 *   PATCH  距離の条件を変える（使っているときだけ）
 *   DELETE やめる（場所と条件を、すぐ行ごと消す。過去の提案に出していた距離の目安も消す）
 * 利用者は user_locations に直接書けない（RLS と列の権限）。書き込みは、本人の確認のあとにこの API だけが行う。
 */

type ReadClient = SupabaseClient<Database>;

async function readStatus(supabase: ReadClient, userId: string): Promise<LocationStatus> {
  // 本人に読める列（距離の条件・最後に更新した日時）だけを読む。マスの列は読めない
  const { data, error } = await supabase
    .from("user_locations")
    .select("max_distance_km, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { enabled: true, maxDistanceKm: data.max_distance_km, updatedAt: data.updated_at }
    : { enabled: false, maxDistanceKm: null, updatedAt: null };
}

/** 登録の手続きが済んだ人だけが使える（設定の画面から使う） */
async function requireRegistered(supabase: ReadClient, userId: string): Promise<void> {
  const { data, error } = await supabase
    .from("profiles")
    .select("status")
    .eq("user_id", userId)
    .single();
  if (error) throw error;
  if (data.status !== "active" && data.status !== "paused") {
    throw new HttpError("precondition_failed", "位置情報は、登録が終わってから使えます。");
  }
}

export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  return jsonResponse<LocationStatus>(await readStatus(supabase, user.id));
});

export const PUT = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, locationUpdateRequestSchema);
  await enforceRateLimit(supabase, "location");
  await requireRegistered(supabase, user.id);

  const current = await readStatus(supabase, user.id);
  if (!current.enabled && body.agreed !== true) {
    throw new HttpError(
      "precondition_failed",
      "位置情報を使う前に、使い方の説明を読んで同意してください。",
    );
  }

  const now = new Date().toISOString();
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("user_locations").upsert(
    {
      user_id: user.id,
      cell_lat: body.cell.lat,
      cell_lng: body.cell.lng,
      updated_at: now,
      // 同意した日時は、はじめて使うときだけ入れる（更新では変えない）
      ...(current.enabled ? {} : { consented_at: now }),
    },
    { onConflict: "user_id" },
  );
  if (error) throw error;

  return jsonResponse<LocationStatus>({
    enabled: true,
    maxDistanceKm: current.maxDistanceKm,
    updatedAt: now,
  });
});

export const PATCH = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const body = await parseJsonBody(request, locationConditionRequestSchema);
  await enforceRateLimit(supabase, "settings");

  const current = await readStatus(supabase, user.id);
  if (!current.enabled) {
    throw new HttpError(
      "precondition_failed",
      "距離の条件は、位置情報を使っているときだけ選べます。",
    );
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("user_locations")
    .update({ max_distance_km: body.maxDistanceKm })
    .eq("user_id", user.id);
  if (error) throw error;

  return jsonResponse<LocationStatus>({ ...current, maxDistanceKm: body.maxDistanceKm });
});

export const DELETE = withErrorHandling(async (request: Request) => {
  // やめる操作は、いつでもできるようにする（回数制限は設定と同じゆるいもの）
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit(supabase, "settings");

  // 場所と条件を消し、過去の提案に出していた距離の目安も消す（1つの DB 関数でまとめて）
  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("stop_location_sharing", { p_user_id: user.id });
  if (error) throw error;

  return jsonResponse<LocationStatus>({ enabled: false, maxDistanceKm: null, updatedAt: null });
});

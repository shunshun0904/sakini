import {
  DISCOVER_PAGE_SIZE,
  discoverQuerySchema,
  interestLabels,
  isPhotoPreview,
  marriageIntentLabel,
  prefectureName,
  priorityLabels,
  type DiscoverItem,
  type DiscoverResponse,
  type DiscoverState,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { jsonResponse, parseSearchParams, withErrorHandling } from "@/lib/http";
import { ensurePhotoPreviews } from "@/lib/photo-preview";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/discover：さがすの一覧（設計判断 122）。?minAge=&maxAge=&prefecture=&page= で絞れる。
 * 一覧は毎晩のバッチが作った候補を、DB 関数 search_discover が今の状態（さがすに出ている・利用中・
 * ブロック・会話済みなど）で絞って返す。本人がさがすに出ていない・お休み中・一覧の準備中などは、
 * state で出し分ける（items は空）。写真は小さくぼかした写しだけを返し、元の写真は送らない。
 * 紹介文は、AI がまとめた人物像の冒頭だけ（本人が書いた自己紹介そのものは返さない）。
 */
export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  const query = parseSearchParams(request, discoverQuerySchema);
  await enforceRateLimit("discover", user.id);

  const { data: statusRows, error: statusError } = await supabase.rpc("discover_status");
  if (statusError) throw statusError;
  const status = statusRows?.[0];
  const dailyPicks = status?.daily_picks ?? 0;
  const picksLeft = Math.max(0, dailyPicks - (status?.picks_today ?? 0));
  const empty = (state: DiscoverState) =>
    jsonResponse<DiscoverResponse>({ state, items: [], nextPage: null, dailyPicks, picksLeft });

  if ((await getServicePhase()) === "prelaunch") return empty("not_started");
  if (!status) return empty("unavailable");
  if (status.status === "paused") return empty("paused");
  if (!status.eligible) return empty("unavailable");
  if (!status.listed) return empty("not_listed");
  if (!status.prepared) return empty("preparing");

  const page = query.page ?? 0;
  const { data: rows, error } = await supabase.rpc("search_discover", {
    p_min_age: query.minAge,
    p_max_age: query.maxAge,
    p_prefecture: query.prefecture,
    // 次のページがあるかを知るため、1人多く読む
    p_limit: DISCOVER_PAGE_SIZE + 1,
    p_offset: page * DISCOVER_PAGE_SIZE,
  });
  if (error) throw error;
  const shown = (rows ?? []).slice(0, DISCOVER_PAGE_SIZE);

  // ぼかした写しのない写真は、ここで作る（この機能より前に承認した写真など）。写真の ID は、
  // 本人として呼んだ search_discover が返したもの（本人が一覧で見てよい人の写真）だけなので、
  // service role で写真を読んでよい
  const missing = shown.flatMap((row) =>
    row.photo_id && !row.photo_preview ? [row.photo_id] : [],
  );
  const made =
    missing.length > 0
      ? await ensurePhotoPreviews(createSupabaseAdminClient(), missing)
      : new Map<string, string>();

  const items: DiscoverItem[] = shown.map((row) => {
    const photo = row.photo_preview || (row.photo_id ? made.get(row.photo_id) : undefined);
    return {
      userId: row.user_id,
      displayName: row.display_name ?? null,
      age: row.age ?? null,
      prefecture: prefectureName(row.prefecture) ?? null,
      intro: row.intro || null,
      interests: interestLabels(row.interests),
      priorities: priorityLabels(row.priorities),
      marriageIntent: marriageIntentLabel(row.marriage_intent),
      photo: isPhotoPreview(photo) ? photo : null,
      picked: row.picked,
    };
  });
  return jsonResponse<DiscoverResponse>({
    state: "ready",
    items,
    nextPage: (rows?.length ?? 0) > DISCOVER_PAGE_SIZE ? page + 1 : null,
    dailyPicks,
    picksLeft,
  });
});

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DISCOVER_PAGE_SIZE,
  PICK_STATUSES,
  interestLabels,
  isPhotoPreview,
  marriageIntentLabel,
  prefectureName,
  priorityLabels,
  type Database,
  type DiscoverItem,
  type DiscoverQuery,
  type DiscoverResponse,
  type DiscoverState,
  type PickItem,
  type PickStatus,
} from "@sakini/shared";
import { ensurePhotoPreviews } from "@/lib/photo-preview";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * さがす（設計判断 122）の一覧と、選んだお相手を読む。API（/api/discover・/api/picks）と画面（/discover）で使う。
 * supabase は本人のクライアント（RLS 付き）。DB 関数が本人（auth.uid()）の分だけを返す
 */
type UserClient = SupabaseClient<Database>;

/**
 * 一覧（相性の高い順）。本人がさがすに出ていない・お休み中・一覧の準備中などは state で出し分ける（items は空）。
 * 写真は小さくぼかした写しだけを返し、元の写真は送らない。紹介文は、AI がまとめた人物像の冒頭だけ
 */
export async function loadDiscover(
  supabase: UserClient,
  query: DiscoverQuery,
): Promise<DiscoverResponse> {
  const { data: statusRows, error: statusError } = await supabase.rpc("discover_status");
  if (statusError) throw statusError;
  const status = statusRows?.[0];
  const dailyPicks = status?.daily_picks ?? 0;
  const picksLeft = Math.max(0, dailyPicks - (status?.picks_today ?? 0));
  // ログインボーナスの残りと上限（今日の人数を使い切ったあとに使う。設計判断 123）
  const bonusPicks = status?.bonus_picks ?? 0;
  const maxBonusPicks = status?.max_bonus_picks ?? 0;
  const empty = (state: DiscoverState): DiscoverResponse => ({
    state,
    items: [],
    nextPage: null,
    dailyPicks,
    picksLeft,
    bonusPicks,
    maxBonusPicks,
  });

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
  return {
    state: "ready",
    items,
    nextPage: (rows?.length ?? 0) > DISCOVER_PAGE_SIZE ? page + 1 : null,
    dailyPicks,
    picksLeft,
    bonusPicks,
    maxBonusPicks,
  };
}

function toPickStatus(value: string): PickStatus {
  return (PICK_STATUSES as readonly string[]).includes(value) ? (value as PickStatus) : "skipped";
}

/** 自分が選んだお相手（新しい順に50件）と、AI が話したか・AIマッチングしたか */
export async function loadPicks(supabase: UserClient): Promise<PickItem[]> {
  const { data, error } = await supabase.rpc("list_my_picks");
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.pick_id,
    displayName: row.display_name ?? null,
    age: row.age ?? null,
    prefecture: prefectureName(row.prefecture) ?? null,
    photo: isPhotoPreview(row.photo_preview) ? row.photo_preview : null,
    status: toPickStatus(row.status),
    createdAt: row.created_at,
    proposalId: row.proposal_id ?? null,
  }));
}

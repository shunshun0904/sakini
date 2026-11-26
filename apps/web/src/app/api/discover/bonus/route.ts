import type { DiscoverBonusResponse } from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { HttpError, jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getServicePhase } from "@/lib/service-phase";

/**
 * POST /api/discover/bonus：ログインボーナスを受け取る（設計判断 123）。Web とアプリが、ホームとさがすを
 * 開いたときに呼ぶ。その日（日本時間）に初めて呼んだときだけ、さがすで選べる人数が1人分たまる
 * （plan_limits の上限まで。さがすに出ていない・お休み中など、さがすを使えない人には付けない）。
 * 数えるのは DB 関数 claim_discover_bonus（本人（auth.uid()）の分だけを扱う）。事前登録のあいだは付けない
 */
export const POST = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit("discoverBonus", user.id);
  if ((await getServicePhase()) === "prelaunch") {
    return jsonResponse<DiscoverBonusResponse>({ granted: false, bonusPicks: 0, maxBonusPicks: 0 });
  }

  const { data, error } = await supabase.rpc("claim_discover_bonus");
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new HttpError("internal_error");
  return jsonResponse<DiscoverBonusResponse>({
    granted: row.granted,
    bonusPicks: row.bonus_picks,
    maxBonusPicks: row.max_bonus_picks,
  });
});

import {
  MATCHING_COUNT_MIN,
  matchingCountFilter,
  todayInJapan,
  type Answers,
  type MatchingCountResponse,
} from "@sakini/shared";
import { requireRequestAuth } from "@/lib/auth";
import { jsonResponse, withErrorHandling } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** 数えるのに使う設問（本人が保存した回答だけを読む） */
const FILTER_QUESTIONS = ["gender", "seeking_gender", "partner_age_range", "partner_prefectures"];

/**
 * GET /api/questionnaire/matching-count：本人が保存した条件（性別・年齢・居住地）に合う人数（設計判断 136）。
 *   数えるのは、年齢確認が済んで使っている人（利用中）のうち、本人の希望する性別で、本人の性別を希望していて、
 *   希望する年齢と居住地に入る人。審査用のアカウントと本人は数えない。
 *   ほかの利用者は RLS で見えないので service role で数えるが、返すのは人数だけで、
 *   下限（MATCHING_COUNT_MIN）より少なければ null にする（細かい条件で人を絞り込めないように）
 */
export const GET = withErrorHandling(async (request: Request) => {
  const { user, supabase } = await requireRequestAuth(request);
  await enforceRateLimit("matchingCount", user.id);

  const { data: rows, error } = await supabase
    .from("questionnaire_answers")
    .select("question_id, answer")
    .eq("user_id", user.id)
    .in("question_id", FILTER_QUESTIONS);
  if (error) throw error;
  const answers = Object.fromEntries(
    (rows ?? []).map((row) => [row.question_id, row.answer]),
  ) as Answers;
  const filter = matchingCountFilter(answers, todayInJapan());
  if (!filter || filter.prefectures.length === 0) {
    return jsonResponse<MatchingCountResponse>({ count: null });
  }

  // 本人の認証を確かめたうえで、人数だけを数える
  const admin = createSupabaseAdminClient();
  const { data: reviewRows, error: reviewError } = await admin
    .from("review_accounts")
    .select("user_id");
  if (reviewError) throw reviewError;
  let query = admin
    .from("profiles")
    .select("user_id", { count: "exact", head: true })
    .eq("status", "active")
    .not("age_verified_at", "is", null)
    .eq("gender", filter.gender)
    .eq("seeking_gender", filter.seekingGender as "female" | "male" | "other")
    .gte("birth_date", filter.bornFrom)
    .lte("birth_date", filter.bornTo)
    .in("prefecture", filter.prefectures)
    .neq("user_id", user.id);
  const excluded = (reviewRows ?? []).map((row) => row.user_id);
  if (excluded.length > 0) query = query.not("user_id", "in", `(${excluded.join(",")})`);
  const { count, error: countError } = await query;
  if (countError) throw countError;

  return jsonResponse<MatchingCountResponse>({
    count: count !== null && count >= MATCHING_COUNT_MIN ? count : null,
  });
});

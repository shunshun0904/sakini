/** この日数、新しいAIマッチングがなければ「お相手の地域を広げる」を案内する */
export const NO_AI_MATCH_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

function latest(values: readonly (string | null | undefined)[]): number | null {
  const times = values
    .filter((v): v is string => Boolean(v))
    .map((v) => new Date(v).getTime())
    .filter((t) => !Number.isNaN(t));
  return times.length > 0 ? Math.max(...times) : null;
}

/**
 * ホームで「お相手の地域を広げる」を案内するか。
 * お相手探しの対象になってから（または最後のAIマッチング、居住地の設定を最後に保存してから）
 * 7日以上たち、まだ広げる余地（選んでいない提供エリアの都道府県）があるときだけ出す。
 */
export function shouldSuggestWiderArea({
  now,
  eligibleSince,
  aiMatchedAt,
  partnerPrefectures,
  partnerAreaSavedAt,
  serviceArea,
}: {
  now: Date;
  /** お相手探しの対象になった日時の候補（年齢確認、質問票の完了、女性は顔写真の承認）。いちばん遅いものを使う */
  eligibleSince: readonly (string | null | undefined)[];
  /** これまでのAIマッチング（お相手の紹介）の日時 */
  aiMatchedAt: readonly string[];
  partnerPrefectures: readonly string[];
  /** お相手の居住地を最後に保存した日時（広げた直後は、効果が出るまで案内しない） */
  partnerAreaSavedAt?: string | null;
  serviceArea: readonly string[];
}): boolean {
  if (eligibleSince.some((v) => !v)) return false; // まだ対象になっていない
  const since = latest([...eligibleSince, ...aiMatchedAt, partnerAreaSavedAt]);
  if (since === null || now.getTime() - since < NO_AI_MATCH_DAYS * DAY_MS) return false;
  const chosen = new Set(partnerPrefectures);
  return serviceArea.some((code) => !chosen.has(code));
}

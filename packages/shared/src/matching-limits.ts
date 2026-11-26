/**
 * 毎晩のAIの会話の上限（設計判断 124。Web・アプリ・サーバーで共通）。
 * - 返事をしていないAIマッチングが上限（plan_limits.max_pending_proposals。5人）に達した人には、
 *   返事をするか期限が切れるまで、毎晩の会話を作らない
 * - しばらく（service_settings の matching_inactive_days。7日）Web もアプリも開いていない人には、
 *   毎晩の会話を作らず、さがすの一覧にも出さない。開けば翌晩から再開する
 */

/** 開いたことを記録する間隔（DB 関数 touch_activity も同じく1時間で区切る） */
export const ACTIVITY_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

/** 前に開いたことを記録してから1時間たったか（記録がなければ true） */
export function isActivityStale(
  lastActiveAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!lastActiveAt) return true;
  const last = Date.parse(lastActiveAt);
  return Number.isNaN(last) || now - last >= ACTIVITY_TOUCH_INTERVAL_MS;
}

/** 返事を待っているAIマッチングが上限に達したか（上限が分からないときは false） */
export function pendingLimitReached(pending: number, limit: number | null | undefined): boolean {
  return typeof limit === "number" && limit > 0 && pending >= limit;
}

/** ホームの案内（返事待ちが上限に達して、毎晩のAIの会話を止めているとき） */
export const PENDING_LIMIT_TEXT = {
  title: "返事を待っているお相手がいます",
  body: (limit: number) =>
    `返事を待っているAIマッチングが${limit}人に達したので、新しいAIの会話をお休みしています。返事をすると、また毎晩AIがお相手と話します。`,
} as const;

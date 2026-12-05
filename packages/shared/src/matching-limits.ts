/**
 * 毎晩の新しいAIマッチングの上限（設計判断 124・197。Web・アプリ・サーバーで共通）。
 * - 返事をしていないAIマッチングが上限（plan_limits.max_pending_proposals。5人）に達した人には、
 *   返事をするか期限が切れるまで、毎晩の自動のAIマッチングをしない
 * - しばらく（service_settings の matching_inactive_days。7日）Web もアプリも開いていない人とは、
 *   新しくAIマッチングせず、さがすの一覧にも出さない。開けば翌晩から再開する
 * - どちらも、すでに始まっているAIどうしの数晩の会話は止めない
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

/**
 * ホームの案内（返事待ちが上限に達して、新しいAIマッチングを止めているとき）。
 * 話している途中の数晩の会話は続く（設計判断 197）
 */
export const PENDING_LIMIT_TEXT = {
  title: "返事を待っているお相手がいます",
  body: (limit: number) =>
    `返事を待っているAIマッチングが${limit}人に達したので、新しいAIマッチングをお休みしています（話している途中の会話は続きます）。返事をすると、また毎晩AIが新しいお相手を選びます。`,
} as const;

/**
 * 毎晩の自動のAIマッチング（profiles.auto_matching。設計判断 197）。本人が設定で止められる。
 * 止めると、毎晩の自動のAIマッチングで選ぶ側にも選ばれる側にもならない。さがすで選んだ・選ばれた会話と、
 * 話している途中の会話は続く。お休み（新しいことを全部止める）とは別
 */
export const AUTO_MATCHING_TEXT = {
  settingLabel: "毎晩の自動のAIマッチング",
  settingDescription:
    "オンにすると、毎晩、あなたのAIが新しいお相手を選んで話し始めます。オフにしても、さがすで選んだお相手・あなたを選んだお相手との会話と、話している途中の会話は続きます。",
  homeTitle: "毎晩の自動のAIマッチングを止めています",
  homeBody: "さがすで選んだお相手・あなたを選んだお相手とは、AIが話します。",
} as const;

import { findQuestion, optionLabel } from "./questionnaire/definition";

/**
 * さがす（設計判断 122）：毎晩のAIマッチングに加えて、本人が選んだお相手とも、その夜の日次バッチで AI が話す。
 * 一覧は毎晩のバッチが作る（互いの条件に合う人を相性の高い順に。距離の条件は使わない）。
 * 一覧に出すのは、ぼかした写真・ニックネーム・年齢・居住地と、AI がまとめた紹介文の冒頭、あなたのAIの趣味・
 * 大切にしていること・結婚についての考えだけ（はっきりした写真とくわしいプロフィールは、AIマッチングしてから）。
 * 選ばれた人には知らせない（Web とアプリで共通）。
 * 1日に選べる人数は無料で3人。その日に初めて開くと、ログインボーナスが1人分たまり（7人分まで）、
 * 今日の人数を使い切ったあとに使える（設計判断 123）
 */

/** 一覧の1ページの人数 */
export const DISCOVER_PAGE_SIZE = 20;

/** 一覧のページの上限（候補は1人あたり最大500人。DB の discover_lists と同じ） */
export const DISCOVER_MAX_PAGE = 24;

/** 年齢で絞るときに選べる範囲 */
export const DISCOVER_AGE_RANGE = { min: 18, max: 99 } as const;

/** 画面で年齢を選ぶときの選択肢（18〜70歳。それより上は「指定なし」で探す。Web とアプリで共通） */
export const DISCOVER_AGE_CHOICES: readonly number[] = Array.from(
  { length: 70 - DISCOVER_AGE_RANGE.min + 1 },
  (_, i) => DISCOVER_AGE_RANGE.min + i,
);

/**
 * 「もっと見る」で読んだ続きを、いまの一覧に足す。読むあいだに一覧が動いて（お休みから戻った人がいて、
 * 順番がずれるなど）同じ人がまた来ても、2回は出さない
 */
export function appendDiscoverItems<T extends { userId: string }>(
  current: readonly T[],
  next: readonly T[],
): T[] {
  const seen = new Set(current.map((item) => item.userId));
  return [...current, ...next.filter((item) => !seen.has(item.userId))];
}

/**
 * 画面の出し分け（GET /api/discover の state）
 * - ready：一覧を出せる
 * - preparing：一覧の候補がまだない（今夜のバッチで作る）
 * - not_listed：本人がさがすに出ていない（見る人は見られる。設定でオンにすると使える）
 * - paused：お相手探しをお休みしている
 * - not_started：事前登録のあいだ（β版から使える）
 * - unavailable：そのほか（本人確認のやり直し中など。理由は出さない）
 */
export const DISCOVER_STATES = [
  "ready",
  "preparing",
  "not_listed",
  "paused",
  "not_started",
  "unavailable",
] as const;
export type DiscoverState = (typeof DISCOVER_STATES)[number];

/**
 * 選んだお相手の状態（GET /api/picks）
 * - queued：次の毎晩の会話（日次バッチ）で AI が話す
 * - scheduled：会話を作り、AI が話し始めるのを待っている（1晩目の発言が見えるまで）
 * - talked：AI が話した（AIマッチングして、最初の発言が見えたら proposalId が入る。設計判断 197）
 * - skipped：今回は AI が話せなかった（理由は出さない）
 */
export const PICK_STATUSES = ["queued", "scheduled", "talked", "skipped"] as const;
export type PickStatus = (typeof PICK_STATUSES)[number];

/** ぼかした写真（data URL）だけを受け付ける。ほかの URL は画面に出さない */
export function isPhotoPreview(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("data:image/jpeg;base64,");
}

function labelsOf(questionId: string, values: readonly string[] | null | undefined): string[] {
  const question = findQuestion(questionId);
  if (!question || !values) return [];
  return values
    .map((value) => optionLabel(question, value))
    .filter((label, i) => label !== values[i]);
}

/** あなたのAIの「人生で大切にしていること」の値を表示名にする。知らない値は出さない */
export function priorityLabels(values: readonly string[] | null | undefined): string[] {
  return labelsOf("life_priorities", values);
}

/** 「結婚についての考え」の値を表示名にする。知らない値は null */
export function marriageIntentLabel(value: string | null | undefined): string | null {
  return value ? (labelsOf("marriage_intent", [value])[0] ?? null) : null;
}

/** さがすの文言（Web とアプリで共通） */
export const DISCOVER_TEXT = {
  title: "さがす",
  lead: "気になる人を選ぶと、次の夜から、あなたのAIがお相手のAIと話し始めます（AIマッチング）。AIどうしは数日かけて話し、その会話はお互いに届きます。選んだことは、お相手には伝わりません。",
  photoNote: "写真はぼかしています。AIマッチングすると、はっきり見えます。",
  pick: "この人と話してもらう",
  picked: "AIが話す予定です",
  confirm: (name: string) =>
    `${name}さんと、次の夜から、あなたのAIが話し始めます。選んだことは、${name}さんには伝わりません。`,
  confirmSubmit: "選ぶ",
  cancel: "やめる",
  picksLeft: (left: number, daily: number) =>
    `今日あと${left}人選べます（1日${daily}人まで。日本時間の0時に戻ります）`,
  noPicksLeft: "今日選べる人数に達しました。日本時間の0時を過ぎると、また選べます。",
  /** 今日の人数を使い切って、ログインボーナスが残っているとき */
  bonusOnly: (bonus: number) =>
    `今日の人数は選びました。ログインボーナスで、あと${bonus}人選べます`,
  /** ログインボーナスの残り（さがすの画面） */
  bonusLeft: (bonus: number, max: number) =>
    `ログインボーナス：あと${bonus}人分（${max}人分までたまります）`,
  bonusNote: (max: number) =>
    `その日に初めて開くと、ログインボーナスが1人分たまります（${max}人分まで）。今日の人数を使い切ったあとに使えます。`,
  /** ログインボーナスがたまったとき（ホームとさがすで出す） */
  bonusGranted: (bonus: number, max: number) =>
    `ログインボーナス：さがすで選べる人数が1人分たまりました（いま${bonus}人分。${max}人分まで）`,
  openDiscover: "さがすを開く",
  more: "もっと見る",
  empty: "条件に合う人がいません。絞り込みを変えてみてください。",
  filter: "絞り込む",
  anyAge: "指定なし",
  anyPrefecture: "どこでも",
  states: {
    preparing: "一覧はまだありません。毎晩、あなたに合いそうな人を選んで、ここに並べます。",
    not_listed:
      "「さがすに出る」がオフになっています。オンにすると、あなたも一覧を見て、お相手を選べます。",
    paused: "お相手探しをお休みしています。再開すると、さがすも使えます。",
    not_started: "さがすは、β版の公開から使えます。",
    unavailable: "いまは、さがすを使えません。",
  } satisfies Record<Exclude<DiscoverState, "ready">, string>,
  picksTitle: "選んだお相手",
  picksEmpty: "まだ選んだお相手はいません。",
  pickStatus: {
    queued: "AIが話す予定です",
    scheduled: "AIが話し始めるのを待っています",
    talked: "AIが話しました",
    skipped: "今回はAIが話せませんでした",
  } satisfies Record<PickStatus, string>,
  matched: "AIマッチングしました",
  /** カードの下の小さな操作（設計判断 182） */
  hide: "非表示にする",
  safety: "通報・ブロック",
  hidden: (name: string) =>
    `${name}さんを非表示にしました。あなたのさがすに出なくなります（相手には伝わりません）。設定の「ブロック・非表示にした人」から戻せます。`,
  undoHide: "元に戻す",
  blocked: (name: string) => `${name}さんをブロックしました。今後この方とはペアになりません。`,
  settingLabel: "さがすに出る",
  settingDescription:
    "オンにすると、互いの条件に合う人の「さがす」に、ぼかした写真・ニックネーム・年齢・居住地・AIがまとめた紹介文の冒頭などが出ます。オフにすると、あなたもさがすを使えません。毎晩の自動のAIマッチングは続きます。",
} as const;

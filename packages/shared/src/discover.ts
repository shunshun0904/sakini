import { findQuestion, optionLabel } from "./questionnaire/definition";

/**
 * さがす（設計判断 122）：毎晩のAIマッチングに加えて、本人が選んだお相手とも、その夜の日次バッチで AI が話す。
 * 一覧は毎晩のバッチが作る（互いの条件に合う人を相性の高い順に。距離の条件は使わない）。
 * 一覧に出すのは、ぼかした写真・ニックネーム・年齢・居住地と、AI がまとめた紹介文の冒頭、あなたのAIの趣味・
 * 大切にしていること・結婚についての考えだけ（はっきりした写真とくわしいプロフィールは、AIマッチングしてから）。
 * 選ばれた人には知らせない（Web とアプリで共通）
 */

/** 一覧の1ページの人数 */
export const DISCOVER_PAGE_SIZE = 20;

/** 一覧のページの上限（候補は1人あたり最大500人。DB の discover_lists と同じ） */
export const DISCOVER_MAX_PAGE = 24;

/** 年齢で絞るときに選べる範囲 */
export const DISCOVER_AGE_RANGE = { min: 18, max: 99 } as const;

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
 * - queued：今夜（日次バッチで）AI が話す
 * - scheduled：会話を作り、AI が話す順番を待っている
 * - talked：AI が話した（AIマッチングしたときは proposalId が入る）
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

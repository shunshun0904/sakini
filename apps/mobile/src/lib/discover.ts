import { appendDiscoverItems, type DiscoverResponse } from "@sakini/shared";

/**
 * さがす（設計判断 122）の画面の状態を変える小さな関数（Web の /discover と同じ動き）。
 * 読み込みは画面（app/(tabs)/discover.tsx）がする
 */

/** 絞り込み（append=false）・もっと見る（append=true）で読んだ一覧を、いまの一覧に写す */
export function mergeDiscoverPage(
  current: DiscoverResponse,
  next: DiscoverResponse,
  append: boolean,
): DiscoverResponse {
  return append ? { ...next, items: appendDiscoverItems(current.items, next.items) } : next;
}

/**
 * お相手を選んだあと：その人に選んだ印を付け、今日あと何人選べるかと、ログインボーナスの残り
 * （今日の人数を使い切ったあとに使う。設計判断 123）を写す
 */
export function markPicked(
  data: DiscoverResponse,
  userId: string,
  picksLeft: number,
  bonusPicks: number,
): DiscoverResponse {
  return {
    ...data,
    picksLeft,
    bonusPicks,
    items: data.items.map((item) => (item.userId === userId ? { ...item, picked: true } : item)),
  };
}

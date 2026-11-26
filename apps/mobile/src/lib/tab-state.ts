import { useSyncExternalStore } from "react";

/**
 * 下のタブの状態（設計判断 117）。
 * visible：登録の手続きが済んだ人だけにタブを出す（ホームが確かめて入れる。Web も手続き中はタブを出さない）。
 * unread：メッセージの未読の数（ホームとメッセージの一覧が、読み込んだときに入れる）
 */
export type TabState = { visible: boolean; unread: number };

let state: TabState = { visible: false, unread: 0 };
const listeners = new Set<() => void>();

export function setTabState(patch: Partial<TabState>): void {
  const next = { ...state, ...patch };
  if (next.visible === state.visible && next.unread === state.unread) return;
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTabState(): TabState {
  return useSyncExternalStore(subscribe, () => state);
}

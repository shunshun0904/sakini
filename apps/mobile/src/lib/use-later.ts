import { useEffect, useRef } from "react";

/**
 * 少しあとに動かす（動きを見せてから次へ進むときに使う）。画面を閉じたら、まだ動いていないものは取りやめる
 */
export function useLater(): (run: () => void, ms: number) => void {
  const timers = useRef<Set<ReturnType<typeof setTimeout>> | null>(null);
  useEffect(() => {
    const pending = (timers.current ??= new Set());
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  return (run, ms) => {
    const pending = (timers.current ??= new Set());
    const timer = setTimeout(() => {
      pending.delete(timer);
      run();
    }, ms);
    pending.add(timer);
  };
}

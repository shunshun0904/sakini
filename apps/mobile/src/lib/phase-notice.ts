import { PHASE_NOTICE_STORAGE_KEY, toServicePhase, type ServicePhase } from "@sakini/shared";
import * as SecureStore from "expo-secure-store";
import { useEffect, useState } from "react";
import type { KeyValueStore } from "./secure-storage";
import type { AppSupabase } from "./supabase";

/**
 * 事前登録・β版のお知らせ（設計判断 140）を、どの段階で見たかを端末に覚える（Web は localStorage）。
 * 保存先が使えない端末でも画面は止めず、アプリを開いている間だけ覚える
 */
export function createPhaseNoticeStore(store: KeyValueStore) {
  let seenInMemory: string | null = null;
  return {
    async seen(): Promise<string | null> {
      if (seenInMemory) return seenInMemory;
      try {
        return await store.getItemAsync(PHASE_NOTICE_STORAGE_KEY);
      } catch {
        return null;
      }
    },
    async remember(phase: ServicePhase): Promise<void> {
      seenInMemory = phase;
      try {
        await store.setItemAsync(PHASE_NOTICE_STORAGE_KEY, phase);
      } catch {
        // 保存できなければ、開いている間だけ覚える
      }
    },
  };
}

export type PhaseNoticeStore = ReturnType<typeof createPhaseNoticeStore>;

export const phaseNotices = createPhaseNoticeStore(SecureStore);

/** いまのサービスの段階（ログインの前でも読める公開の関数）。読めないときは null（印を出さない） */
export async function loadServicePhase(supabase: AppSupabase): Promise<ServicePhase | null> {
  try {
    const { data, error } = await supabase.rpc("service_phase");
    return error ? null : toServicePhase(data);
  } catch {
    return null;
  }
}

/** 画面を開いたときに段階を読む（読むまでは null） */
export function useServicePhase(supabase: AppSupabase): ServicePhase | null {
  const [phase, setPhase] = useState<ServicePhase | null>(null);
  useEffect(() => {
    let active = true;
    void loadServicePhase(supabase).then((next) => {
      if (active) setPhase(next);
    });
    return () => {
      active = false;
    };
  }, [supabase]);
  return phase;
}

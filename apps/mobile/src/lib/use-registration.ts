import { canAccess, resolveNextPath, type AppPath } from "@sakini/shared";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { loadOnboardingState, routeAfterStep, type LoadedState } from "./onboarding";
import { useServices, useSession } from "./services";
import type { AppSupabase } from "./supabase";
import { currentTermsVersion } from "./terms-version";

export type ScreenResult<T> =
  { status: "loading" } | { status: "ready"; data: T } | { status: "error" };

export type RegistrationContext = { supabase: AppSupabase; userId: string; state: LoadedState };

/**
 * 登録の手続きの画面で、いまの状態と画面のデータを読む。
 * その画面を開けない状態（前の手続きがまだ・利用できない）なら、次に進むべき画面へ移す（Web の requirePageAccess と同じ）。
 * load は毎回同じ関数を渡す（モジュールの関数など）。
 */
export function useRegistrationScreen<T>(
  path: AppPath,
  load: (context: RegistrationContext) => Promise<T>,
) {
  const router = useRouter();
  const { supabase, api } = useServices();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  // メールアドレスを登録して、ログインの状態を新しくしたら（設計判断 211）、読み直して次の画面へ移す
  const email = session?.user.email ?? null;
  const [result, setResult] = useState<ScreenResult<T>>({ status: "loading" });

  /** 読み込む。ほかの画面へ移したときは null */
  const fetchData = useCallback(async (): Promise<ScreenResult<T> | null> => {
    if (!userId) return null;
    try {
      // 同意済みかは、サーバーのいまの規約の版で判定する（設計判断 175）
      const state = await loadOnboardingState(
        supabase,
        { id: userId, email },
        currentTermsVersion(api),
      );
      if (!state) return { status: "error" };
      if (!canAccess(path, state)) {
        router.replace(routeAfterStep(resolveNextPath(state)));
        return null;
      }
      return { status: "ready", data: await load({ supabase, userId, state }) };
    } catch {
      return { status: "error" };
    }
  }, [supabase, api, userId, email, path, load, router]);

  useEffect(() => {
    let active = true;
    void fetchData().then((next) => {
      if (active && next) setResult(next);
    });
    return () => {
      active = false;
    };
  }, [fetchData]);

  const reload = useCallback(async () => {
    setResult({ status: "loading" });
    const next = await fetchData();
    if (next) setResult(next);
  }, [fetchData]);

  return { result, reload, userId };
}

import { isOlderThan } from "@sakini/shared";
import Constants from "expo-constants";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { AppSupabase } from "./supabase";

/** いま動いているアプリのバージョン（app.json の version。ビルドに埋め込まれる） */
export function currentAppVersion(): string {
  return Constants.expoConfig?.version ?? "0.0.0";
}

export type UpdateCheck =
  { required: false } | { required: true; current: string; minimum: string };

/**
 * 運営が決めた最低バージョン（DB 関数 app_requirements。設計判断 78）より古いかを確かめる。
 * 読めないとき（電波が悪いなど）は、案内を出さない（使えなくしない）
 */
export async function checkUpdate(
  supabase: Pick<AppSupabase, "rpc">,
  current: string = currentAppVersion(),
): Promise<UpdateCheck> {
  const { data, error } = await supabase.rpc("app_requirements");
  const minimum = error ? null : (data?.[0]?.min_app_version ?? null);
  if (minimum && isOlderThan(current, minimum)) return { required: true, current, minimum };
  return { required: false };
}

/** 起動したときと、アプリが前面に戻ったときに確かめる */
export function useUpdateCheck(supabase: AppSupabase): UpdateCheck {
  const [result, setResult] = useState<UpdateCheck>({ required: false });
  useEffect(() => {
    let active = true;
    const run = () => {
      void checkUpdate(supabase).then((r) => {
        if (active) setResult(r);
      });
    };
    run();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") run();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [supabase]);
  return result;
}

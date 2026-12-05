import { ACTIVITY_TOUCH_INTERVAL_MS } from "@sakini/shared";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

type TouchClient = {
  rpc: (name: "touch_activity") => PromiseLike<{ error: unknown }>;
};

/**
 * 開いたことを記録する（設計判断 124）。ログインしている間、起動したときと前面に戻ったときに、
 * 前の記録から1時間たっていれば記録する（しばらく開いていない人は、毎晩の新しいAIマッチングの相手にしないため。
 * DB 関数 touch_activity も1時間で区切る）。記録できなかったときは、次に前面に戻ったときにまた試す
 */
export function useActivityHeartbeat(supabase: TouchClient, signedIn: boolean): void {
  const last = useRef(0);
  useEffect(() => {
    if (!signedIn) return;
    const touch = () => {
      const now = Date.now();
      if (now - last.current < ACTIVITY_TOUCH_INTERVAL_MS) return;
      last.current = now;
      Promise.resolve(supabase.rpc("touch_activity")).then(
        ({ error }) => {
          if (error) last.current = 0;
        },
        () => {
          last.current = 0;
        },
      );
    };
    touch();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") touch();
    });
    return () => subscription.remove();
  }, [supabase, signedIn]);
}

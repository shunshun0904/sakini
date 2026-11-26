"use client";

import { useEffect } from "react";
import { isLocationRefreshDue } from "@sakini/shared";
import { api } from "@/lib/api-client";
import { isGeolocationGranted, readApproximateCell } from "@/lib/geolocation";

/**
 * 位置情報を使っている人がホームを開いたとき、最後の更新から12時間たっていれば、場所を新しくする（設計判断 118）。
 * ブラウザの許可がすでに出ているときだけ動く（許可を求める画面は出さない）。うまくいかなくても何も出さず、
 * 次に開いたときにまた試す
 */
export function LocationAutoRefresh({ updatedAt }: { updatedAt: string | null }) {
  useEffect(() => {
    if (!isLocationRefreshDue(updatedAt)) return;
    let cancelled = false;
    void (async () => {
      if (!(await isGeolocationGranted()) || cancelled) return;
      try {
        const cell = await readApproximateCell();
        if (!cancelled) await api.updateLocation({ cell });
      } catch {
        // 取れなかった・送れなかったときは、次に開いたときにまた試す
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [updatedAt]);
  return null;
}

import { toLocationCell, type LocationCell } from "@sakini/shared";

/**
 * ブラウザの位置情報（設計判断 118。docs/location.md）。
 * 今の場所を取ったら、その場で約2km四方のマスの番号に丸める。正確な緯度・経度は、この関数の外へ出さない。
 * 高い精度は求めない（enableHighAccuracy: false）。少し前に取った場所があれば、それを使う。
 */

export type LocationFailure = "unsupported" | "denied" | "unavailable" | "outside";

export const LOCATION_FAILURE_MESSAGES: Record<LocationFailure, string> = {
  unsupported: "このブラウザでは、位置情報を使えません。",
  denied:
    "ブラウザで位置情報が許可されていません。ブラウザの設定でこのサイトに位置情報を許可してから、もう一度お試しください。",
  unavailable: "今の場所を取れませんでした。電波の良いところで、もう一度お試しください。",
  outside: "位置情報は、日本の中でだけ使えます。",
};

export class LocationFailureError extends Error {
  constructor(readonly reason: LocationFailure) {
    super(LOCATION_FAILURE_MESSAGES[reason]);
  }
}

/** 今の場所を、マスの番号で返す（取れなければ LocationFailureError） */
export function readApproximateCell(): Promise<LocationCell> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new LocationFailureError("unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const cell = toLocationCell(position.coords.latitude, position.coords.longitude);
        if (cell) resolve(cell);
        else reject(new LocationFailureError("outside"));
      },
      (error) =>
        reject(
          new LocationFailureError(
            error.code === error.PERMISSION_DENIED ? "denied" : "unavailable",
          ),
        ),
      { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 20 * 1000 },
    );
  });
}

/** ブラウザの位置情報の許可が、すでに出ているか（許可を求めずに確かめる。分からなければ false） */
export async function isGeolocationGranted(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.permissions) return false;
    const status = await navigator.permissions.query({ name: "geolocation" });
    return status.state === "granted";
  } catch {
    return false;
  }
}

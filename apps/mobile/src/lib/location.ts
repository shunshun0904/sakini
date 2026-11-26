import { isLocationRefreshDue, toLocationCell, type LocationCell } from "@sakini/shared";
import * as Location from "expo-location";
import type { AppApi } from "./api";

/**
 * 端末の位置情報（設計判断 118。docs/location.md）。Android では「おおよその位置」の権限だけを使う
 * （app.json で、正確な位置とバックグラウンドの権限を外している）。今の場所を取ったら、その場で
 * 約2km四方のマスの番号に丸める。正確な緯度・経度は、この関数の外へ出さない
 */

export type LocationFailure = "denied" | "unavailable" | "outside";

export const LOCATION_FAILURE_MESSAGES: Record<LocationFailure, string> = {
  denied:
    "端末で位置情報が許可されていません。端末の設定でこのアプリに位置情報を許可してから、もう一度お試しください。",
  unavailable: "今の場所を取れませんでした。電波の良いところで、もう一度お試しください。",
  outside: "位置情報は、日本の中でだけ使えます。",
};

export class LocationFailureError extends Error {
  constructor(readonly reason: LocationFailure) {
    super(LOCATION_FAILURE_MESSAGES[reason]);
  }
}

/** 端末の位置情報の許可の今の状態（許可を求めずに確かめる） */
export async function locationPermission(): Promise<"granted" | "denied" | "undetermined"> {
  const { status } = await Location.getForegroundPermissionsAsync();
  return status === "granted" ? "granted" : status === "denied" ? "denied" : "undetermined";
}

/**
 * 今の場所を、マスの番号で返す。ask のときだけ、まだなら許可を求める（説明と同意のあとに呼ぶ）。
 * 取れなければ LocationFailureError
 */
export async function readApproximateCell({ ask }: { ask: boolean }): Promise<LocationCell> {
  let { status, canAskAgain } = await Location.getForegroundPermissionsAsync();
  if (status !== "granted" && ask && canAskAgain) {
    ({ status } = await Location.requestForegroundPermissionsAsync());
  }
  if (status !== "granted") throw new LocationFailureError("denied");

  let latitude: number;
  let longitude: number;
  try {
    // 高い精度は求めない（おおよその位置の権限でも取れる精度）
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
    ({ latitude, longitude } = position.coords);
  } catch {
    throw new LocationFailureError("unavailable");
  }
  const cell = toLocationCell(latitude, longitude);
  if (!cell) throw new LocationFailureError("outside");
  return cell;
}

/**
 * 位置情報を使っている人がアプリを開いたとき、最後の更新から12時間たっていれば、場所を新しくする。
 * 許可がすでに出ているときだけ動く（許可を求める画面は出さない）。うまくいかなくても何も出さず、
 * 次に開いたときにまた試す
 */
export async function refreshLocationIfDue(
  api: Pick<AppApi, "getLocation" | "updateLocation">,
): Promise<void> {
  try {
    const status = await api.getLocation();
    if (!status.enabled || !isLocationRefreshDue(status.updatedAt)) return;
    if ((await locationPermission()) !== "granted") return;
    await api.updateLocation({ cell: await readApproximateCell({ ask: false }) });
  } catch {
    // 次に開いたときにまた試す
  }
}

import type { DeviceReportRequest } from "@sakini/shared";
import * as Application from "expo-application";
import { Platform } from "react-native";

/**
 * 起動したときにサーバーへ送る、端末の識別子（不正な複数アカウントの検出。設計判断 100）。
 * Android の端末 ID（ANDROID_ID。アプリの署名の鍵と端末ごとに決まり、入れ直しても同じ）。
 * サーバーは鍵付きのハッシュにしてから残す。iOS の公開は Android の後なので、まだ送らない
 */
export function deviceReport(
  platform: string = Platform.OS,
  readAndroidId: () => string | null = () => Application.getAndroidId(),
): DeviceReportRequest | null {
  if (platform !== "android") return null;
  try {
    const id = readAndroidId();
    return id ? { platform: "android", deviceId: id } : null;
  } catch {
    return null;
  }
}

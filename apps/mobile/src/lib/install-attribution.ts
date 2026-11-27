import { attributionFromQuery, type SignupAttribution } from "@sakini/shared";
import * as Application from "expo-application";
import { Platform } from "react-native";

/**
 * 広告の効果測定（設計判断 129・130）：Google Play がアプリに渡す参照元（install referrer）から、広告などの来た元
 * （utm の来た元・媒体・キャンペーン）を読む。登録の同意のときにだけサーバーへ送る。
 * - Web の Google Play の案内（設計判断 127）や、広告から直接 Google Play を開くリンクの referrer に入れた utm が届く。
 *   ストアで見つけて入れたときは、Google Play が utm_source=google-play&utm_medium=organic を渡す
 * - アプリを入れた時刻を来た時刻として送る（30日を過ぎていれば、サーバーが数えない）
 * - 読めなくても登録は止めない。iOS の公開は Android の後なので、まだ読まない
 */
export type InstallAttributionDeps = {
  platform: string;
  readReferrer: () => Promise<string>;
  readInstalledAt: () => Promise<Date>;
};

const DEFAULT_DEPS: InstallAttributionDeps = {
  platform: Platform.OS,
  readReferrer: () => Application.getInstallReferrerAsync(),
  readInstalledAt: () => Application.getInstallationTimeAsync(),
};

export async function installAttribution(
  deps: InstallAttributionDeps = DEFAULT_DEPS,
): Promise<SignupAttribution | undefined> {
  if (deps.platform !== "android") return undefined;
  let referrer: string;
  try {
    referrer = await deps.readReferrer();
  } catch {
    return undefined;
  }
  const attribution = attributionFromQuery(referrer ?? "");
  if (!attribution) return undefined;

  let landedAt: string | undefined;
  try {
    const installedAt = await deps.readInstalledAt();
    landedAt = Number.isFinite(installedAt.getTime()) ? installedAt.toISOString() : undefined;
  } catch {
    landedAt = undefined;
  }
  return { ...attribution, ...(landedAt ? { landedAt } : {}) };
}

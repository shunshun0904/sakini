import { ANDROID_PACKAGE } from "./app-links";

/**
 * Web から Android アプリ（Google Play）への入手の案内（設計判断 127）。
 * Google Play でアプリを公開し、GitHub の変数 NEXT_PUBLIC_GOOGLE_PLAY_PACKAGE（パッケージ名）を入れたときだけ出す
 * （公開前に出すと、開いても「見つかりません」になるため）。Google の公式バッジの画像は使わず、文字のボタンにする。
 * Play Console のストアの掲載情報のレポートで、どこから来た人かを utm_source と utm_campaign ごとに見られるよう、
 * リンクに付ける（referrer の中に URL の形で入れる）。広告などの utm 付きのリンクから来た人は、その値を引き継ぐ
 */

/** 置く場所（utm_campaign の既定の値にする） */
export type AppDownloadPlacement = "top_hero" | "top_bottom" | "footer";

export type Campaign = { source: string; campaign: string };

/** 広告などから来ていないときの utm_source */
export const DEFAULT_SOURCE = "sakini_web";

/** 画面の文言 */
export const APP_DOWNLOAD_TEXT = {
  button: "Android アプリを Google Play で入手",
  footer: "Android アプリ（Google Play）",
  trademark: "Google Play は Google LLC の商標です。",
} as const;

/** utm の値として受け付けるもの（英数字と . _ - の64文字まで。そのほかは使わない） */
const UTM_VALUE = /^[A-Za-z0-9._-]{1,64}$/;

/** 引き継いだ utm を、そのページを離れても使えるようにしまっておく場所（ブラウザのタブの中だけ） */
const STORAGE_KEY = "sakini:app-download-campaign";

/** パッケージ名として正しければそのまま、そうでなければ空（空ならリンクを出さない） */
export function androidPackageOf(value: string | undefined): string {
  const pkg = (value ?? "").trim();
  return ANDROID_PACKAGE.test(pkg) ? pkg : "";
}

/**
 * Google Play のアプリのページ（Google Play の案内のとおり details?id=<パッケージ名>）。
 * utm は referrer の中に、URL の形にして入れる
 */
export function googlePlayUrl(pkg: string, { source, campaign }: Campaign): string {
  const url = new URL("https://play.google.com/store/apps/details");
  url.searchParams.set("id", pkg);
  url.searchParams.set(
    "referrer",
    new URLSearchParams({ utm_source: source, utm_campaign: campaign }).toString(),
  );
  return url.toString();
}

/**
 * 開いているページの URL の utm（広告などのリンク）を読む。utm_source が正しい形のときだけ返す。
 * utm_campaign がない・形が違うときは、置く場所の名前を使う
 */
export function campaignFromSearch(
  search: string,
  placement: AppDownloadPlacement,
): Campaign | null {
  const params = new URLSearchParams(search);
  const source = params.get("utm_source") ?? "";
  if (!UTM_VALUE.test(source)) return null;
  const campaign = params.get("utm_campaign") ?? "";
  return { source, campaign: UTM_VALUE.test(campaign) ? campaign : placement };
}

/** ブラウザのタブの中にしまう（使えないブラウザでは何もしない） */
export function rememberCampaign(campaign: Campaign, storage: Pick<Storage, "setItem">): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(campaign));
  } catch {
    // 使えないときは、そのページのリンクにだけ付ける
  }
}

/** しまっておいた utm を読む（形が違う・使えないときは null） */
export function rememberedCampaign(storage: Pick<Storage, "getItem">): Campaign | null {
  try {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) ?? "null") as Partial<Campaign> | null;
    if (value && UTM_VALUE.test(value.source ?? "") && UTM_VALUE.test(value.campaign ?? "")) {
      return { source: value.source!, campaign: value.campaign! };
    }
  } catch {
    // 使えない・壊れているときは、引き継がない
  }
  return null;
}

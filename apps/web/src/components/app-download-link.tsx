"use client";

import { useEffect } from "react";
import { PhoneIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui/button";
import {
  APP_DOWNLOAD_TEXT,
  DEFAULT_SOURCE,
  campaignFromSearch,
  googlePlayUrl,
  rememberCampaign,
  rememberedCampaign,
  type AppDownloadPlacement,
  type Campaign,
} from "@/lib/app-download";

/** ブラウザのタブの中の保存先（使えないブラウザでは null） */
function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** いま使う utm：開いているページの URL のもの → しまってあるもの → 置く場所の既定 */
function currentCampaign(placement: AppDownloadPlacement): Campaign {
  const storage = tabStorage();
  const fromUrl = campaignFromSearch(window.location.search, placement);
  if (fromUrl) {
    if (storage) rememberCampaign(fromUrl, storage);
    return fromUrl;
  }
  return (
    (storage && rememberedCampaign(storage)) ?? { source: DEFAULT_SOURCE, campaign: placement }
  );
}

/**
 * Android アプリを Google Play で入手するリンク（設計判断 127）。Google の公式バッジの画像は使わない文字のボタン。
 * 出すかどうか（パッケージ名が入っているか）は、置く側が決める
 */
export function AppDownloadLink({
  pkg,
  placement,
  variant = "button",
}: {
  /** Google Play で公開した Android アプリのパッケージ名 */
  pkg: string;
  placement: AppDownloadPlacement;
  /** button：トップのボタン、link：フッターの文字のリンク */
  variant?: "button" | "link";
}) {
  // 広告などの utm 付きのリンクから来たら、ほかのページに移っても引き継げるよう、開いたときにしまっておく
  useEffect(() => {
    const fromUrl = campaignFromSearch(window.location.search, placement);
    const storage = tabStorage();
    if (fromUrl && storage) rememberCampaign(fromUrl, storage);
  }, [placement]);

  return (
    <a
      href={googlePlayUrl(pkg, { source: DEFAULT_SOURCE, campaign: placement })}
      target="_blank"
      rel="noopener noreferrer"
      // 押したときに、引き継いだ utm でリンクを作り直す（画面は描き直さない）
      onClick={(event) => {
        event.currentTarget.href = googlePlayUrl(pkg, currentCampaign(placement));
      }}
      className={
        variant === "button"
          ? buttonClass("secondary")
          : "inline-flex items-center gap-1.5 font-bold text-brand-strong underline"
      }
    >
      <PhoneIcon width={18} height={18} />
      {variant === "button" ? APP_DOWNLOAD_TEXT.button : APP_DOWNLOAD_TEXT.footer}
    </a>
  );
}

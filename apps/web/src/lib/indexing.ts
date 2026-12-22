import type { Metadata } from "next";
import { PATHS } from "@sakini/shared";

/**
 * 検索への掲載（設計判断 120）。既定は載せない（app/layout.tsx の robots が noindex）。
 * NEXT_PUBLIC_SITE_INDEXING を "true" にしてビルドしたときだけ、決めた公開のページを載せる。
 * 始める日はオーナーが決める（事前登録の告知に合わせる。docs/deployment.md の 3.9）。値はビルドのときに埋め込まれる
 */
export function siteIndexingEnabled(): boolean {
  return process.env.NEXT_PUBLIC_SITE_INDEXING === "true";
}

/**
 * 検索に載せる公開のページ（サイトマップにも出す）。ログイン後の画面・管理画面・ログイン・登録の手続き・招待・
 * 待機リスト・メールアドレスの変更・利用停止の画面は入れない（どれも noindex のまま）
 */
export const INDEXABLE_PATHS = [
  PATHS.top,
  PATHS.pricing,
  PATHS.trial,
  PATHS.promise,
  PATHS.help,
  PATHS.about,
  PATHS.safety,
  PATHS.terms,
  PATHS.privacy,
  PATHS.commerce,
  PATHS.contact,
  PATHS.accountDeletion,
] as const;

export type IndexablePath = (typeof INDEXABLE_PATHS)[number];

/**
 * 公開のページの metadata。掲載を始めていれば index、まだならほかのページと同じ noindex。
 * 正規の URL（canonical）は問い合わせを付けないページの URL にする。アプリから開く ?view=app の表示も、
 * 同じ内容の別の URL なので、元のページを指す
 */
export function publicPageMetadata(path: IndexablePath, metadata: Metadata = {}): Metadata {
  const index = siteIndexingEnabled();
  return {
    ...metadata,
    robots: { index, follow: index },
    alternates: { canonical: path },
  };
}

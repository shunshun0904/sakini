import type { MetadataRoute } from "next";
import { publicEnv } from "@/lib/env";
import { INDEXABLE_PATHS, siteIndexingEnabled } from "@/lib/indexing";

/** サイトマップ（設計判断 120）。検索に載せる公開のページだけ。掲載を始めるまでは空 */
export default function sitemap(): MetadataRoute.Sitemap {
  if (!siteIndexingEnabled()) return [];
  return INDEXABLE_PATHS.map((path) => ({ url: `${publicEnv.siteUrl}${path}` }));
}

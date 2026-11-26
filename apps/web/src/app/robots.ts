import type { MetadataRoute } from "next";
import { publicEnv } from "@/lib/env";
import { siteIndexingEnabled } from "@/lib/indexing";

/**
 * robots.txt（設計判断 120）。検索に載せない画面も、ここでは止めない（robots.txt で止めると、
 * 画面の noindex が読まれず、ほかから張られたリンクで検索に出ることがある）。止めるのは API だけ。
 * 掲載を始めたら、サイトマップの場所を書く
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    ...(siteIndexingEnabled() ? { sitemap: `${publicEnv.siteUrl}/sitemap.xml` } : {}),
  };
}

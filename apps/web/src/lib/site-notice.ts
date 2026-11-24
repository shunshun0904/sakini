import "server-only";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

/** 画面に出す、障害などのお知らせ（設計判断 69） */
export type SiteNoticeView = { id: string; title: string; body: string; created_at: string };

/**
 * いま出しているお知らせ（なければ null）。未ログインの画面でも使うため、公開用の関数
 * current_site_notice を呼ぶ。1回の描画の中では1度だけ読む。
 * 読めないときは出さない（Supabase 自体が止まっているときは、運営の SNS などで知らせる）。
 */
export const getSiteNotice = cache(async (): Promise<SiteNoticeView | null> => {
  const supabase = createClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase.rpc("current_site_notice");
  if (error) {
    console.error("[site-notice] failed to load", error);
    return null;
  }
  return data?.[0] ?? null;
});

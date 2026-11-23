import "server-only";
import { createClient } from "@supabase/supabase-js";
import { DEFAULT_SERVICE_AREA, type Database } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

/**
 * 提供エリアの都道府県コード（service_settings.service_area_prefectures）。
 * 未ログインのトップ画面でも使うため、公開用の関数 get_service_area_prefectures を呼ぶ。
 */
export async function getServiceArea(): Promise<string[]> {
  const supabase = createClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase.rpc("get_service_area_prefectures");
  if (error) {
    console.error("[service-area] failed to load", error);
    return [...DEFAULT_SERVICE_AREA];
  }
  return data ?? [...DEFAULT_SERVICE_AREA];
}

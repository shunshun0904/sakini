import "server-only";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { toServicePhase, type Database, type ServicePhase } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

/**
 * サービスの段階（service_settings.service_phase）。事前登録・β版・正式公開。
 * 未ログインの画面でも使うため、公開用の関数 service_phase を呼ぶ。1回の描画の中では1度だけ読む。
 * 読めないときは、DB と同じく料金ありの「正式公開」として扱う（メッセージの権利は DB の can_message() が決める）。
 */
export const getServicePhase = cache(async (): Promise<ServicePhase> => {
  const supabase = createClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase.rpc("service_phase");
  if (error) {
    console.error("[service-phase] failed to load", error);
    return "live";
  }
  return toServicePhase(data);
});

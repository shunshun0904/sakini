import { createClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

/**
 * GET /api/health：死活監視の窓口（Sentry の稼働監視などから定期的に呼ぶ）。
 * DB に届くかも確かめる。中身は返さない。
 */
export async function GET() {
  const supabase = createClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await supabase.rpc("service_phase");
  if (error) {
    console.error("[health] database unreachable", error);
    return Response.json({ status: "degraded" }, { status: 503 });
  }
  return Response.json({ status: "ok" });
}

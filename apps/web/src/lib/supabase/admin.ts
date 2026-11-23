import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@sakini/shared";
import { publicEnv } from "@/lib/env";
import { serverEnv } from "@/lib/server-env";

/**
 * service role（secret キー）の Supabase クライアント。RLS を越えるため、
 * 呼び出す前に必ず利用者の認証と権限を確かめること。ブラウザには渡さない。
 */
export function createSupabaseAdminClient() {
  return createClient<Database>(publicEnv.supabaseUrl, serverEnv.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type SupabaseAdminClient = ReturnType<typeof createSupabaseAdminClient>;

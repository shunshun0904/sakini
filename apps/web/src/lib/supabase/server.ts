import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "@sakini/shared";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";

/**
 * Server Component・Route Handler 用の Supabase クライアント（Cookie のセッション、RLS が効く）。
 * Server Component では Cookie を書けないため、更新は proxy.ts のセッション更新に任せる。
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Component から呼ばれたときは書けない。proxy.ts が更新する
        }
      },
    },
  });
}

"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@sakini/shared";
import { publicEnv } from "@/lib/env";

let client: ReturnType<typeof createBrowserClient<Database>> | undefined;

/** ブラウザ用の Supabase クライアント（RLS 付きで直接読み書きする） */
export function getSupabaseBrowserClient() {
  client ??= createBrowserClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey);
  return client;
}

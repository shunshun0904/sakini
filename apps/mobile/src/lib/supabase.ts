import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppState, Platform } from "react-native";
import type { Database } from "@sakini/shared";
import type { AppConfig } from "./env";
import { authStorage } from "./secure-storage";

export type AppSupabase = SupabaseClient<Database>;

/** Supabase のクライアント。データの読み取りは Web と同じく RLS で本人の分だけに絞られる */
export function createAppSupabase(config: AppConfig): AppSupabase {
  return createClient<Database>(config.supabaseUrl, config.supabasePublishableKey, {
    auth: {
      storage: authStorage,
      // SecureStore の鍵に使える文字（英数字・「.」「-」「_」）だけにする
      storageKey: "sakini-auth",
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
}

/** アプリが前面にある間だけ、ログインの期限を自動で延ばす（裏に回ったら止める） */
export function refreshWhileActive(supabase: AppSupabase): () => void {
  if (Platform.OS === "web") return () => {};
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
  return () => subscription.remove();
}

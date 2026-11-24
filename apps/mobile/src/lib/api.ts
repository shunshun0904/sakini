import { createApiClient } from "@sakini/api-client";
import type { AppConfig } from "./env";

type SessionSource = {
  auth: {
    getSession(): Promise<{ data: { session: { access_token: string } | null } }>;
  };
};

export type AppApi = ReturnType<typeof createApiClient>;

/**
 * 利用者向けAPI（Next.js の /api/*）のクライアント。
 * Cookie は使わず、Supabase のアクセストークンを Authorization: Bearer で渡す（API は両方を受け付ける）。
 */
export function createAppApi(
  config: AppConfig,
  supabase: SessionSource,
  fetchImpl?: typeof fetch,
): AppApi {
  return createApiClient({
    baseUrl: config.webUrl,
    getAccessToken: async () => {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

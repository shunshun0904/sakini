import { createApiClient } from "@sakini/api-client";
import type { AppConfig } from "./env";

type SessionSource = {
  auth: {
    getSession(): Promise<{ data: { session: { access_token: string } | null } }>;
  };
};

type ApiClient = ReturnType<typeof createApiClient>;

/**
 * アプリで使う利用者向けAPI。有料会員の申し込みとお支払いの管理（Stripe。billing）は入れない。
 * ストアの決まりで、アプリからストアの課金以外の支払いへ導けないため（設計判断 70）。
 * 型からも外すので、アプリのコードから呼ぼうとすると型チェックで止まる。
 */
export type AppApi = Omit<ApiClient, "billing">;

/**
 * 利用者向けAPI（Next.js の /api/*）のクライアント。
 * Cookie は使わず、Supabase のアクセストークンを Authorization: Bearer で渡す（API は両方を受け付ける）。
 */
export function createAppApi(
  config: AppConfig,
  supabase: SessionSource,
  fetchImpl?: typeof fetch,
): AppApi {
  const { billing: _billing, ...api } = createApiClient({
    baseUrl: config.webUrl,
    getAccessToken: async () => {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  return api;
}

/**
 * Google ログインの戻り・ログアウトの転送先（設計判断 159）。
 * route handler の request.nextUrl は、ロードバランサーの裏ではサーバーの起動の設定（https://0.0.0.0:3000）
 * から作られる。転送先にそのアドレスを出さず、相対のパスで返すことを確かめる
 * （メールのリンク（/auth/confirm）は、ボタンを押してブラウザで確かめる画面にした。lib/email-link.test.ts。設計判断 183）
 */
import { SIGNED_OUT_LOGIN_PATH } from "@sakini/shared";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = {
  exchangeCodeForSession: vi.fn(),
  signOut: vi.fn(),
};

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth }),
}));
vi.mock("@/lib/auth", () => ({ assertSameOrigin: vi.fn() }));

const { GET: callback } = await import("./callback/route");
const { POST: signout } = await import("./signout/route");

/** コンテナの中でサーバーが受け取る形（ブラウザは https://<ドメイン>/… を開いている） */
const INSIDE = "https://0.0.0.0:3000";

function location(response: Response): string | null {
  return response.headers.get("location");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/auth/callback（Google ログインの戻り）", () => {
  it("セッションができたら next へ、できなければログインの画面へ、どちらも相対で移す", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    const ok = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&next=/home`));
    expect(location(ok)).toBe("/home");

    auth.exchangeCodeForSession.mockResolvedValue({ error: { message: "bad code" } });
    const failed = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c`));
    expect(location(failed)).toBe("/login?error=oauth_failed");
  });

  it("Google の画面でキャンセルしたときは、エラーを出さずにログインの画面へ戻す（設計判断 210）", async () => {
    const cancelled = await callback(
      new NextRequest(
        `${INSIDE}/auth/callback?next=/home&error=access_denied&error_description=denied`,
      ),
    );
    expect(location(cancelled)).toBe(`/login?next=${encodeURIComponent("/home")}`);

    // 利用停止など、Supabase が断ったとき（error_code が付く）は失敗として知らせる
    const banned = await callback(
      new NextRequest(
        `${INSIDE}/auth/callback?next=/home&error=access_denied&error_code=user_banned`,
      ),
    );
    expect(location(banned)).toBe("/login?error=oauth_failed");
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
});

describe("/auth/signout（ログアウト）", () => {
  it("ログアウトして、ログインの画面（ログアウトしました）へ相対で移す（303。設計判断 160）", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    const response = await signout(new NextRequest(`${INSIDE}/auth/signout`, { method: "POST" }));
    expect(response.status).toBe(303);
    expect(location(response)).toBe(SIGNED_OUT_LOGIN_PATH);
    expect(SIGNED_OUT_LOGIN_PATH).toBe("/login?signed_out=1");
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});

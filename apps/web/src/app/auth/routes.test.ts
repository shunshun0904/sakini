/**
 * ログインのリンク・Google ログインの戻り・ログアウトの転送先（設計判断 159）。
 * route handler の request.nextUrl は、ロードバランサーの裏ではサーバーの起動の設定（https://0.0.0.0:3000）
 * から作られる。転送先にそのアドレスを出さず、相対のパスで返すことを確かめる
 */
import { PATHS, SIGNED_OUT_LOGIN_PATH } from "@sakini/shared";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = {
  verifyOtp: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  signOut: vi.fn(),
};

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth }),
}));
vi.mock("@/lib/billing", () => ({ syncBillingEmail: vi.fn() }));
vi.mock("@/lib/auth", () => ({ assertSameOrigin: vi.fn() }));

const { GET: confirm } = await import("./confirm/route");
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

describe("/auth/confirm（メールのログインのリンク）", () => {
  it("確かめられたら、next のパスへ相対で移す（0.0.0.0 へは移さない）", async () => {
    auth.verifyOtp.mockResolvedValue({ data: { user: { id: "u1" }, session: {} }, error: null });
    const response = await confirm(
      new NextRequest(`${INSIDE}/auth/confirm?token_hash=t&type=email&next=/onboarding`),
    );
    expect(response.status).toBe(307);
    expect(location(response)).toBe("/onboarding");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ type: "email", token_hash: "t" });
  });

  it("リンクの形が違う・確かめられないときは、ログインの画面へ相対で移す", async () => {
    const missing = await confirm(new NextRequest(`${INSIDE}/auth/confirm?type=email`));
    expect(location(missing)).toBe("/login?error=link_invalid");
    expect(auth.verifyOtp).not.toHaveBeenCalled();

    auth.verifyOtp.mockResolvedValue({ data: {}, error: { message: "expired" } });
    const expired = await confirm(
      new NextRequest(`${INSIDE}/auth/confirm?token_hash=t&type=email`),
    );
    expect(location(expired)).toBe("/login?error=link_invalid");
  });

  it("外のサイトの next は、既定のパスに置き換える", async () => {
    auth.verifyOtp.mockResolvedValue({ data: { user: { id: "u1" }, session: {} }, error: null });
    const response = await confirm(
      new NextRequest(`${INSIDE}/auth/confirm?token_hash=t&type=email&next=https://evil.example`),
    );
    expect(location(response)).toBe("/onboarding");
  });

  it("メールアドレスの変更の確認は、済んだことを伝えるページへ相対で移す", async () => {
    auth.verifyOtp.mockResolvedValue({
      data: { user: { id: "u1", email: "new@example.com", new_email: null }, session: {} },
      error: null,
    });
    const response = await confirm(
      new NextRequest(`${INSIDE}/auth/confirm?token_hash=t&type=email_change`),
    );
    expect(location(response)).toBe(PATHS.emailChanged);
  });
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

/**
 * Google・LINE・X・Facebook のログインの戻り・ログアウトの転送先（設計判断 159）。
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
const rpc = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth, rpc }),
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

describe("/auth/callback（Google・LINE・X・Facebook のログインの戻り）", () => {
  it("セッションができたら next へ、できなければログインの画面へ、どちらも相対で移す", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    const ok = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&next=/home`));
    expect(location(ok)).toBe("/home");

    auth.exchangeCodeForSession.mockResolvedValue({ error: { message: "bad code" } });
    const failed = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c`));
    expect(location(failed)).toBe("/login?error=oauth_failed");
  });

  it("押したボタンのサービス（via）を、失敗の文言のためにログインの画面へ渡す。決めた名前のほかは渡さない（設計判断 212）", async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: { message: "bad code" } });
    const line = await callback(
      new NextRequest(`${INSIDE}/auth/callback?code=c&next=/home&via=line`),
    );
    expect(location(line)).toBe("/login?error=oauth_failed&via=line");

    const google = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&via=google`));
    expect(location(google)).toBe("/login?error=oauth_failed&via=google");

    // X（設計判断 213）
    const x = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&via=x`));
    expect(location(x)).toBe("/login?error=oauth_failed&via=x");

    // Facebook（設計判断 214）
    const facebook = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&via=facebook`));
    expect(location(facebook)).toBe("/login?error=oauth_failed&via=facebook");

    // Apple（設計判断 215）
    const apple = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&via=apple`));
    expect(location(apple)).toBe("/login?error=oauth_failed&via=apple");

    const unknown = await callback(
      new NextRequest(`${INSIDE}/auth/callback?code=c&via=${encodeURIComponent("x&error=1")}`),
    );
    expect(location(unknown)).toBe("/login?error=oauth_failed");
    // 古い OAuth 1.0a の名前（twitter）は使わない
    const twitter = await callback(new NextRequest(`${INSIDE}/auth/callback?code=c&via=twitter`));
    expect(location(twitter)).toBe("/login?error=oauth_failed");
  });

  it("相手の画面でキャンセルしたときは、エラーを出さずにログインの画面へ戻す（設計判断 210・212・213・214・215）", async () => {
    const cancelled = await callback(
      new NextRequest(
        `${INSIDE}/auth/callback?next=/home&via=google&error=access_denied&error_description=denied`,
      ),
    );
    expect(location(cancelled)).toBe(`/login?next=${encodeURIComponent("/home")}`);

    // LINE の資料には大文字の書き方もある
    const lineCancelled = await callback(
      new NextRequest(`${INSIDE}/auth/callback?next=/home&via=line&error=ACCESS_DENIED`),
    );
    expect(location(lineCancelled)).toBe(`/login?next=${encodeURIComponent("/home")}`);

    // X でキャンセルしたとき（Supabase は X の付けた access_denied だけを付けて戻す。設計判断 213）
    const xCancelled = await callback(
      new NextRequest(`${INSIDE}/auth/callback?next=/home&via=x&error=access_denied`),
    );
    expect(location(xCancelled)).toBe(`/login?next=${encodeURIComponent("/home")}`);

    // Facebook でキャンセルしたとき（Facebook が error_code を付けても、Supabase は error と説明だけを付けて戻す。設計判断 214）
    const facebookCancelled = await callback(
      new NextRequest(
        `${INSIDE}/auth/callback?next=/home&via=facebook&error=access_denied&error_description=Permissions+error`,
      ),
    );
    expect(location(facebookCancelled)).toBe(`/login?next=${encodeURIComponent("/home")}`);

    // Apple の画面でキャンセルを押したとき（Apple の資料では user_cancelled_authorize。設計判断 215）
    const appleCancelled = await callback(
      new NextRequest(
        `${INSIDE}/auth/callback?next=/home&via=apple&error=user_cancelled_authorize`,
      ),
    );
    expect(location(appleCancelled)).toBe(`/login?next=${encodeURIComponent("/home")}`);

    // 利用停止など、Supabase が断ったとき（error_code が付く）は失敗として知らせる
    const banned = await callback(
      new NextRequest(
        `${INSIDE}/auth/callback?next=/home&via=line&error=access_denied&error_code=user_banned`,
      ),
    );
    expect(location(banned)).toBe("/login?error=oauth_failed&via=line");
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
    expect(rpc).not.toHaveBeenCalled();
  });

  it("scope=all は、すべての端末を切ってから、この端末もログアウトする（設計判断 238）", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    rpc.mockResolvedValue({ error: null });
    const response = await signout(
      new NextRequest(`${INSIDE}/auth/signout?scope=all`, { method: "POST" }),
    );
    expect(rpc).toHaveBeenCalledWith("sign_out_all_devices");
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(location(response)).toBe(SIGNED_OUT_LOGIN_PATH);
  });

  it("ほかの端末を切れなければ、ログアウトしたことにせず、設定で知らせる", async () => {
    rpc.mockResolvedValue({ error: { message: "network" } });
    const response = await signout(
      new NextRequest(`${INSIDE}/auth/signout?scope=all`, { method: "POST" }),
    );
    expect(location(response)).toBe("/settings?signout=failed");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("next=settings は、ログインの後に設定へ戻る。ほかの行き先は受け付けない", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    const go = async (next: string) =>
      location(
        await signout(new NextRequest(`${INSIDE}/auth/signout?next=${next}`, { method: "POST" })),
      );
    expect(await go("settings")).toBe("/login?signed_out=1&next=/settings");
    expect(await go("https://example.com")).toBe(SIGNED_OUT_LOGIN_PATH);
  });
});

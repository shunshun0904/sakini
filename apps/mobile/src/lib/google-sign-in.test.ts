import * as WebBrowser from "expo-web-browser";
import {
  createPkcePair,
  googleAuthorizeUrl,
  googleSignInAvailable,
  readOAuthCallback,
  signInWithGoogle,
} from "./google-sign-in";
import type { AppSupabase } from "./supabase";

// RFC 7636 の付録 B の例（この乱数なら、鍵と SHA-256 は下の値になる）
const RFC_RANDOM = [
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105,
  214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
];
const RFC_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  getRandomBytes: jest.fn(() => new Uint8Array(RFC_RANDOM)),
  // 端末の SHA-256 の代わりに、Node.js の SHA-256 で計算する
  digest: jest.fn(async (_algorithm: string, data: Uint8Array) => {
    const hash: Uint8Array = jest
      .requireActual("crypto")
      .createHash("sha256")
      .update(data)
      .digest();
    return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength);
  }),
}));
jest.mock("expo-linking", () => ({ createURL: (path: string) => `sakini://${path}` }));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));

const CONFIG = {
  supabaseUrl: "https://abcdefgh.supabase.co",
  supabasePublishableKey: "sb_publishable_xxx",
};
const REDIRECT = "sakini://auth/callback";
const openAuthSession = WebBrowser.openAuthSessionAsync as jest.Mock;

function fakeSupabase(setSessionError: Error | null = null) {
  const setSession = jest.fn(async () => ({ data: {}, error: setSessionError }));
  return { supabase: { auth: { setSession } } as unknown as AppSupabase, setSession };
}

function tokenResponse(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 404, json: async () => body } as Response;
}

const originalFetch = globalThis.fetch;
let fetchMock: jest.Mock;

beforeEach(() => {
  openAuthSession.mockReset();
  fetchMock = jest.fn(async () =>
    tokenResponse({ access_token: "access-1", refresh_token: "refresh-1", token_type: "bearer" }),
  );
  globalThis.fetch = fetchMock;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

describe("ボタンを出すか（設計判断 210）", () => {
  it("設定が有効で、Android のときだけ出す（iOS は審査ガイドライン 4.8 の条件を満たすまで出さない）", () => {
    expect(googleSignInAvailable(true, "android")).toBe(true);
    expect(googleSignInAvailable(false, "android")).toBe(false);
    expect(googleSignInAvailable(true, "ios")).toBe(false);
    expect(googleSignInAvailable(true, "web")).toBe(false);
  });
});

describe("PKCE の鍵（RFC 7636。設計判断 210）", () => {
  it("32バイトの乱数から43文字の鍵を作り、その SHA-256 を Base64URL にする", async () => {
    await expect(createPkcePair()).resolves.toEqual({
      verifier: RFC_VERIFIER,
      challenge: RFC_CHALLENGE,
    });
  });
});

describe("Supabase のログインの入口の URL", () => {
  it("Google・戻り先・鍵の SHA-256・アカウントを選ぶ画面を付ける", () => {
    const url = googleAuthorizeUrl(`${CONFIG.supabaseUrl}/`, REDIRECT, RFC_CHALLENGE);
    expect(url.startsWith("https://abcdefgh.supabase.co/auth/v1/authorize?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({
      provider: "google",
      redirect_to: REDIRECT,
      code_challenge: RFC_CHALLENGE,
      code_challenge_method: "s256",
      prompt: "select_account",
    });
  });
});

describe("戻ってきた URL を読む", () => {
  it("code はクエリから読む（フラグメントの code は使わない）", () => {
    expect(readOAuthCallback(`${REDIRECT}?code=abc`)).toEqual({
      code: "abc",
      error: null,
      errorCode: null,
    });
    expect(readOAuthCallback(`${REDIRECT}#code=abc`).code).toBeNull();
  });

  it("エラーはクエリとフラグメントのどちらからも読む", () => {
    expect(
      readOAuthCallback(
        `${REDIRECT}?error=access_denied&error_code=user_banned#error=access_denied`,
      ),
    ).toEqual({ code: null, error: "access_denied", errorCode: "user_banned" });
    expect(readOAuthCallback(`${REDIRECT}#error=server_error&sb=`).error).toBe("server_error");
  });
});

describe("Google でログインする", () => {
  it("ブラウザで Supabase の入口を開き、戻った code と鍵をログインの鍵に替えて、クライアントに渡す", async () => {
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-1` });
    const { supabase, setSession } = fakeSupabase();

    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({ status: "signed-in" });

    expect(openAuthSession).toHaveBeenCalledWith(
      googleAuthorizeUrl(CONFIG.supabaseUrl, REDIRECT, RFC_CHALLENGE),
      REDIRECT,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://abcdefgh.supabase.co/auth/v1/token?grant_type=pkce");
    expect(init.method).toBe("POST");
    // 新しい形の鍵は apikey だけに入れる
    expect(init.headers).toEqual({
      apikey: "sb_publishable_xxx",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      auth_code: "code-1",
      code_verifier: RFC_VERIFIER,
    });
    expect(setSession).toHaveBeenCalledWith({
      access_token: "access-1",
      refresh_token: "refresh-1",
    });
  });

  it("ブラウザを閉じたときは、何も替えずに「やめた」を返す", async () => {
    const { supabase, setSession } = fakeSupabase();
    for (const type of ["cancel", "dismiss"]) {
      openAuthSession.mockResolvedValueOnce({ type });
      await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({ status: "cancelled" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setSession).not.toHaveBeenCalled();
  });

  it("Google の画面でキャンセルした（access_denied だけ）は「やめた」、利用停止などは失敗", async () => {
    const { supabase } = fakeSupabase();
    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=access_denied&error_description=denied#error=access_denied&sb=`,
    });
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({ status: "cancelled" });

    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=access_denied&error_code=user_banned#error=access_denied&error_code=user_banned`,
    });
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "callback",
    });

    openAuthSession.mockResolvedValueOnce({ type: "success", url: REDIRECT });
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "callback",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("code を替えられない（期限切れ・通信の失敗・形の違う返事）ときは失敗", async () => {
    const { supabase, setSession } = fakeSupabase();
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-1` });

    fetchMock.mockResolvedValueOnce(tokenResponse({ code: "flow_state_expired" }, false));
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "exchange",
    });
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "exchange",
    });
    fetchMock.mockResolvedValueOnce(tokenResponse({ access_token: "access-1" }));
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "exchange",
    });
    expect(setSession).not.toHaveBeenCalled();
  });

  it("鍵をクライアントに渡せない・ブラウザを開けないときは失敗", async () => {
    openAuthSession.mockResolvedValueOnce({ type: "success", url: `${REDIRECT}?code=code-1` });
    const { supabase } = fakeSupabase(new Error("invalid JWT"));
    await expect(signInWithGoogle(supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "session",
    });

    openAuthSession.mockRejectedValueOnce(new Error("WebBrowser is already open"));
    await expect(signInWithGoogle(fakeSupabase().supabase, CONFIG)).resolves.toEqual({
      status: "failed",
      reason: "start",
    });
  });
});

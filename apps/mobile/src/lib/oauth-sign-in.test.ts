import * as WebBrowser from "expo-web-browser";
import {
  createPkcePair,
  oauthAuthorizeUrl,
  oauthSignInProviders,
  readOAuthCallback,
  signInWithOAuthProvider,
} from "./oauth-sign-in";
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

describe("どのボタンを出すか（設計判断 210・212・213・214・215）", () => {
  const all = {
    lineAuthEnabled: true,
    appleAuthEnabled: true,
    googleAuthEnabled: true,
    xAuthEnabled: true,
    facebookAuthEnabled: true,
  };

  it("設定が有効なものを LINE・Apple・Google・X・Facebook の順に、Android のときだけ出す", () => {
    expect(oauthSignInProviders(all, "android")).toEqual([
      "line",
      "apple",
      "google",
      "x",
      "facebook",
    ]);
    expect(oauthSignInProviders({ ...all, lineAuthEnabled: false }, "android")).toEqual([
      "apple",
      "google",
      "x",
      "facebook",
    ]);
    expect(oauthSignInProviders({ ...all, appleAuthEnabled: false }, "android")).toEqual([
      "line",
      "google",
      "x",
      "facebook",
    ]);
    expect(oauthSignInProviders({ ...all, googleAuthEnabled: false }, "android")).toEqual([
      "line",
      "apple",
      "x",
      "facebook",
    ]);
    expect(oauthSignInProviders({ ...all, xAuthEnabled: false }, "android")).toEqual([
      "line",
      "apple",
      "google",
      "facebook",
    ]);
    expect(oauthSignInProviders({ ...all, facebookAuthEnabled: false }, "android")).toEqual([
      "line",
      "apple",
      "google",
      "x",
    ]);
    expect(
      oauthSignInProviders(
        {
          lineAuthEnabled: false,
          appleAuthEnabled: false,
          googleAuthEnabled: false,
          xAuthEnabled: false,
          facebookAuthEnabled: false,
        },
        "android",
      ),
    ).toEqual([]);
  });

  it("iOS では出さない（審査ガイドライン 4.8 の条件を満たすまで。Apple も、端末の仕組みで作るまで出さない）", () => {
    expect(oauthSignInProviders(all, "ios")).toEqual([]);
    expect(oauthSignInProviders(all, "web")).toEqual([]);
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
    const url = oauthAuthorizeUrl(`${CONFIG.supabaseUrl}/`, "google", REDIRECT, RFC_CHALLENGE);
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

  it("LINE は Supabase のカスタムの連携（custom:line）にし、ほかのパラメーターは付けない（設計判断 212）", () => {
    const url = oauthAuthorizeUrl(CONFIG.supabaseUrl, "line", REDIRECT, RFC_CHALLENGE);
    expect(url.startsWith("https://abcdefgh.supabase.co/auth/v1/authorize?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({
      provider: "custom:line",
      redirect_to: REDIRECT,
      code_challenge: RFC_CHALLENGE,
      code_challenge_method: "s256",
    });
  });

  it("X は組み込みの OAuth 2.0 の x にし、ほかのパラメーターは付けない（設計判断 213）", () => {
    const url = oauthAuthorizeUrl(CONFIG.supabaseUrl, "x", REDIRECT, RFC_CHALLENGE);
    expect(url.startsWith("https://abcdefgh.supabase.co/auth/v1/authorize?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({
      provider: "x",
      redirect_to: REDIRECT,
      code_challenge: RFC_CHALLENGE,
      code_challenge_method: "s256",
    });
  });

  it("Facebook は組み込みの facebook にし、ほかのパラメーターは付けない（設計判断 214）", () => {
    const url = oauthAuthorizeUrl(CONFIG.supabaseUrl, "facebook", REDIRECT, RFC_CHALLENGE);
    expect(url.startsWith("https://abcdefgh.supabase.co/auth/v1/authorize?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({
      provider: "facebook",
      redirect_to: REDIRECT,
      code_challenge: RFC_CHALLENGE,
      code_challenge_method: "s256",
    });
  });

  it("Apple は組み込みの apple にし、ほかのパラメーターは付けない（form_post などは Supabase が付ける。設計判断 215）", () => {
    const url = oauthAuthorizeUrl(CONFIG.supabaseUrl, "apple", REDIRECT, RFC_CHALLENGE);
    expect(url.startsWith("https://abcdefgh.supabase.co/auth/v1/authorize?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(Object.fromEntries(params)).toEqual({
      provider: "apple",
      redirect_to: REDIRECT,
      code_challenge: RFC_CHALLENGE,
      code_challenge_method: "s256",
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

  it("フラグメントに関係のない値（Facebook が戻り先に付けることがあると言われる #_=_ など）があっても、code を読む", () => {
    expect(readOAuthCallback(`${REDIRECT}?code=abc#_=_`)).toEqual({
      code: "abc",
      error: null,
      errorCode: null,
    });
  });
});

describe("Google・LINE・X・Facebook・Apple でログインする", () => {
  it("ブラウザで Supabase の入口を開き、戻った code と鍵をログインの鍵に替えて、クライアントに渡す", async () => {
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-1` });
    const { supabase, setSession } = fakeSupabase();

    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "signed-in",
    });

    expect(openAuthSession).toHaveBeenCalledWith(
      oauthAuthorizeUrl(CONFIG.supabaseUrl, "google", REDIRECT, RFC_CHALLENGE),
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

  it("LINE も同じ流れで、入口だけが custom:line になる（設計判断 212）", async () => {
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-2` });
    const { supabase, setSession } = fakeSupabase();

    await expect(signInWithOAuthProvider(supabase, CONFIG, "line")).resolves.toEqual({
      status: "signed-in",
    });

    expect(openAuthSession).toHaveBeenCalledWith(
      oauthAuthorizeUrl(CONFIG.supabaseUrl, "line", REDIRECT, RFC_CHALLENGE),
      REDIRECT,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      auth_code: "code-2",
      code_verifier: RFC_VERIFIER,
    });
    expect(setSession).toHaveBeenCalledTimes(1);
  });

  it("X も同じ流れで、入口だけが x になる（設計判断 213）", async () => {
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-3` });
    const { supabase, setSession } = fakeSupabase();

    await expect(signInWithOAuthProvider(supabase, CONFIG, "x")).resolves.toEqual({
      status: "signed-in",
    });

    expect(openAuthSession).toHaveBeenCalledWith(
      oauthAuthorizeUrl(CONFIG.supabaseUrl, "x", REDIRECT, RFC_CHALLENGE),
      REDIRECT,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      auth_code: "code-3",
      code_verifier: RFC_VERIFIER,
    });
    expect(setSession).toHaveBeenCalledTimes(1);
  });

  it("Facebook も同じ流れで、入口だけが facebook になる（設計判断 214）", async () => {
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-4#_=_` });
    const { supabase, setSession } = fakeSupabase();

    await expect(signInWithOAuthProvider(supabase, CONFIG, "facebook")).resolves.toEqual({
      status: "signed-in",
    });

    expect(openAuthSession).toHaveBeenCalledWith(
      oauthAuthorizeUrl(CONFIG.supabaseUrl, "facebook", REDIRECT, RFC_CHALLENGE),
      REDIRECT,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      auth_code: "code-4",
      code_verifier: RFC_VERIFIER,
    });
    expect(setSession).toHaveBeenCalledTimes(1);
  });

  it("Apple も同じ流れで、入口だけが apple になる（Apple から Supabase へはフォームで送られ、アプリへは code で戻る。設計判断 215）", async () => {
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-5` });
    const { supabase, setSession } = fakeSupabase();

    await expect(signInWithOAuthProvider(supabase, CONFIG, "apple")).resolves.toEqual({
      status: "signed-in",
    });

    expect(openAuthSession).toHaveBeenCalledWith(
      oauthAuthorizeUrl(CONFIG.supabaseUrl, "apple", REDIRECT, RFC_CHALLENGE),
      REDIRECT,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      auth_code: "code-5",
      code_verifier: RFC_VERIFIER,
    });
    expect(setSession).toHaveBeenCalledTimes(1);
  });

  it("ブラウザを閉じたときは、何も替えずに「やめた」を返す", async () => {
    const { supabase, setSession } = fakeSupabase();
    for (const type of ["cancel", "dismiss"]) {
      openAuthSession.mockResolvedValueOnce({ type });
      await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
        status: "cancelled",
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setSession).not.toHaveBeenCalled();
  });

  it("相手の画面でキャンセルした（access_denied・Apple の user_cancelled_authorize だけ）は「やめた」、利用停止などは失敗", async () => {
    const { supabase } = fakeSupabase();
    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=access_denied&error_description=denied#error=access_denied&sb=`,
    });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "cancelled",
    });

    // LINE は大文字の ACCESS_DENIED を返すことがあり、Supabase はそのまま戻す（設計判断 212）
    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=ACCESS_DENIED&error_description=The+resource+owner+denied+the+request.`,
    });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "line")).resolves.toEqual({
      status: "cancelled",
    });

    // X の画面でキャンセルしたときも access_denied だけが付く（設計判断 213）
    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=access_denied#error=access_denied&sb=`,
    });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "x")).resolves.toEqual({
      status: "cancelled",
    });

    // Facebook の画面でキャンセルしたとき。Facebook が error_code を付けても、Supabase は error と説明だけを付けて戻す（設計判断 214）
    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=access_denied&error_description=Permissions+error#error=access_denied&error_description=Permissions+error&sb=`,
    });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "facebook")).resolves.toEqual({
      status: "cancelled",
    });

    // Apple の画面でキャンセルを押したとき（Apple の資料では user_cancelled_authorize。設計判断 215）
    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=user_cancelled_authorize#error=user_cancelled_authorize&sb=`,
    });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "apple")).resolves.toEqual({
      status: "cancelled",
    });

    openAuthSession.mockResolvedValueOnce({
      type: "success",
      url: `${REDIRECT}?error=access_denied&error_code=user_banned#error=access_denied&error_code=user_banned`,
    });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "failed",
      reason: "callback",
    });

    openAuthSession.mockResolvedValueOnce({ type: "success", url: REDIRECT });
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "failed",
      reason: "callback",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("code を替えられない（期限切れ・通信の失敗・形の違う返事）ときは失敗", async () => {
    const { supabase, setSession } = fakeSupabase();
    openAuthSession.mockResolvedValue({ type: "success", url: `${REDIRECT}?code=code-1` });

    fetchMock.mockResolvedValueOnce(tokenResponse({ code: "flow_state_expired" }, false));
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "failed",
      reason: "exchange",
    });
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "failed",
      reason: "exchange",
    });
    fetchMock.mockResolvedValueOnce(tokenResponse({ access_token: "access-1" }));
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "failed",
      reason: "exchange",
    });
    expect(setSession).not.toHaveBeenCalled();
  });

  it("鍵をクライアントに渡せない・ブラウザを開けないときは失敗", async () => {
    openAuthSession.mockResolvedValueOnce({ type: "success", url: `${REDIRECT}?code=code-1` });
    const { supabase } = fakeSupabase(new Error("invalid JWT"));
    await expect(signInWithOAuthProvider(supabase, CONFIG, "google")).resolves.toEqual({
      status: "failed",
      reason: "session",
    });

    openAuthSession.mockRejectedValueOnce(new Error("WebBrowser is already open"));
    await expect(signInWithOAuthProvider(fakeSupabase().supabase, CONFIG, "line")).resolves.toEqual(
      {
        status: "failed",
        reason: "start",
      },
    );
  });
});

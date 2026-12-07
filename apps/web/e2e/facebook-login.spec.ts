import { createHmac, randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import {
  EMAIL_REGISTRATION_TEXT,
  FACEBOOK_LOGIN_TEXT,
  OAUTH_DIVIDER_TEXT,
  OAUTH_FAILED_TEXT,
  PATHS,
} from "@sakini/shared";
import { adminClient, runSql, uniqueEmail } from "./helpers";

/**
 * Facebook でのログイン（設計判断 214）。本物の Facebook の代わりに偽の Facebook を用意して、ログインの画面の
 * 「Facebookでログイン」から、Supabase Auth の組み込みの facebook を通って戻るまでを確かめる。
 * - 偽の Facebook は、手元に立てる小さなサーバー。Supabase Auth の facebook は、認可の画面（ログインのダイアログ）と
 *   API（アクセストークンの発行と利用者情報）の行き先を、ひとつの url（supabase/config.toml の
 *   [auth.external.facebook]）で置き換えるので、決まった番号（24391）で待ち受ける。API は Supabase Auth（Docker の
 *   コンテナ）が host.docker.internal で呼ぶ
 * - ブラウザは host.docker.internal を引けないので、Supabase Auth の認可の入り口（/auth/v1/authorize）の応答だけを
 *   ブラウザの通信の差し替え（page.route）で受け、転送先（location）を 127.0.0.1 に書き換える（x-login.spec.ts と同じ）
 */

/**
 * 偽の Facebook の番号（supabase/config.toml の [auth.external.facebook] の url と同じにする）。外向きの通信に自動で
 * 割り当てる番号（一時ポート。Linux の既定は 32768〜60999）より下にする（x-login.spec.ts と同じ理由）
 */
const FAKE_FACEBOOK_PORT = 24391;
/** Supabase Auth のコンテナから見た偽の Facebook（config.toml の url） */
const FAKE_FACEBOOK_FOR_AUTH = `http://host.docker.internal:${FAKE_FACEBOOK_PORT}`;
/** ブラウザから見た偽の Facebook */
const FAKE_FACEBOOK_FOR_BROWSER = `http://127.0.0.1:${FAKE_FACEBOOK_PORT}`;
/** 偽の Facebook のアプリ（Meta のアプリの App ID・App Secret にあたる。config.toml と同じ値） */
const CLIENT_ID = "sakini-local-fake-facebook";
const CLIENT_SECRET = "sakini-local-fake-facebook";

/** Facebook の利用者（Graph API の /me の答え。email は、Facebook からメールアドレスを受け取れるときだけ） */
type FacebookUser = {
  id: string;
  name: string;
  first_name: string;
  last_name: string;
  picture: { data: { height: number; width: number; is_silhouette: boolean; url: string } };
  email?: string;
};

/** 偽の Facebook が受けたアクセストークンの発行の要求（ok：発行したか） */
type TokenRequest = { clientId: string; clientSecret: string; form: URLSearchParams; ok: boolean };

/** 偽の Facebook のログインのダイアログが開かれた回（query：Supabase Auth が付けたもの、answer：戻り先へ付けたもの） */
type AuthorizeCall = { query: URLSearchParams; answer: Record<string, string> };

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

/** Facebook の利用者を作る（ユーザー ID は、アプリごとに決まる数字だけの ID） */
function newUser(email?: string): FacebookUser {
  const id = `${Date.now()}${randomInt(10, 100)}`;
  return {
    id,
    name: "フェイスブック テスト",
    first_name: "テスト",
    last_name: "フェイスブック",
    picture: {
      data: {
        height: 50,
        width: 50,
        is_silhouette: false,
        url: `https://example.com/facebook-e2e/${id}.jpg`,
      },
    },
    ...(email ? { email } : {}),
  };
}

/** Supabase Auth の戻り先（Meta のアプリの「有効な OAuth リダイレクト URI」に登録する URL にあたる） */
function callbackUrl(): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/callback`;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Basic 認証のヘッダーのクライアント ID とシークレット（ないときは空） */
function basicCredentials(authorization: string): { id: string; secret: string } {
  if (!authorization.startsWith("Basic ")) return { id: "", secret: "" };
  const decoded = Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return { id: "", secret: "" };
  return {
    id: decodeURIComponent(decoded.slice(0, colon)),
    secret: decodeURIComponent(decoded.slice(colon + 1)),
  };
}

/** Graph API の appsecret_proof（アクセストークンを App Secret で署名した HMAC-SHA256 の16進） */
function appSecretProof(accessToken: string): string {
  return createHmac("sha256", CLIENT_SECRET).update(accessToken).digest("hex");
}

/** Graph API の誤りの形 */
function graphError(res: ServerResponse, status: number, message: string, code: number): void {
  sendJson(res, status, { error: { message, type: "OAuthException", code } });
}

/**
 * 偽の Facebook（Facebook ログインと同じパスの、ログインのダイアログ・アクセストークンの発行・利用者情報の取得）。
 * ログインのダイアログは、テストで決めた答え（answerAuthorize）を付けて、すぐに戻り先（redirect_uri）へ返す。
 * アプリの ID とシークレットは、Basic 認証のヘッダーと要求の本文のどちらで来ても受ける（Supabase Auth が使う
 * golang.org/x/oauth2 は、窓口に合う方を自分で選ぶ）。認可のコードは1回だけ使える。利用者情報は、アクセストークンと
 * appsecret_proof の両方が合うときだけ返す
 */
async function startFakeFacebook() {
  const codes = new Map<string, FacebookUser>();
  const tokens = new Map<string, FacebookUser>();
  /** 認可のコードごとに発行したアクセストークン */
  const issued = new Map<string, string>();
  const tokenRequests: TokenRequest[] = [];
  /** 利用者情報の取得（authorization：ヘッダー、fields：求めた項目、proof：appsecret_proof） */
  const userRequests: { authorization: string; fields: string; proof: string; ok: boolean }[] = [];
  /** ログインのダイアログへの答え（テストごとに answerAuthorize で決める）と、開かれた回 */
  let answer: (() => Record<string, string>) | undefined;
  let authorizeCalls: AuthorizeCall[] = [];

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (req.method === "GET" && path === "/dialog/oauth") {
      if (!answer) return sendJson(res, 500, { error: "server_error" });
      const call: AuthorizeCall = { query: url.searchParams, answer: answer() };
      authorizeCalls.push(call);
      // 同意なら code、キャンセルなら error を、state と一緒に戻り先へ付ける。Facebook は戻り先に「#_=_」を
      // 付けることがあると言われるので、偽の Facebook も付ける（付いていても困らないことを確かめる）
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      for (const [key, value] of Object.entries(call.answer)) back.searchParams.set(key, value);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      back.hash = "_=_";
      res.writeHead(302, { location: back.toString() });
      res.end();
      return;
    }
    if (req.method === "POST" && path === "/oauth/access_token") {
      const form = new URLSearchParams(await readBody(req));
      const basic = basicCredentials(req.headers.authorization ?? "");
      const clientId = basic.id || (form.get("client_id") ?? "");
      const clientSecret = basic.secret || (form.get("client_secret") ?? "");
      const request: TokenRequest = { clientId, clientSecret, form, ok: false };
      tokenRequests.push(request);
      if (clientId !== CLIENT_ID || clientSecret !== CLIENT_SECRET) {
        return graphError(res, 400, "Error validating client secret.", 1);
      }
      const code = form.get("code") ?? "";
      const user = codes.get(code);
      if (!user) {
        return graphError(res, 400, "Invalid verification code format.", 100);
      }
      codes.delete(code);
      const accessToken = randomHex(24);
      tokens.set(accessToken, user);
      issued.set(code, accessToken);
      request.ok = true;
      return sendJson(res, 200, {
        access_token: accessToken,
        token_type: "bearer",
        expires_in: 5_183_944,
      });
    }
    if (req.method === "GET" && path === "/me") {
      const authorization = req.headers.authorization ?? "";
      const accessToken = authorization.replace(/^Bearer /, "");
      const proof = url.searchParams.get("appsecret_proof") ?? "";
      const request = {
        authorization,
        fields: url.searchParams.get("fields") ?? "",
        proof,
        ok: false,
      };
      userRequests.push(request);
      const user = tokens.get(accessToken);
      if (!user) return graphError(res, 400, "Invalid OAuth access token data.", 190);
      if (proof !== appSecretProof(accessToken)) {
        return graphError(res, 400, "Invalid appsecret_proof provided in the API argument", 100);
      }
      request.ok = true;
      return sendJson(res, 200, user);
    }
    sendJson(res, 404, { error: "not_found" });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => sendJson(res, 500, { error: "server_error" }));
  });
  // ブラウザ（手元）と Supabase Auth のコンテナの両方から呼ばれるので、手元のすべての宛先で待ち受ける
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(FAKE_FACEBOOK_PORT, "0.0.0.0", resolve);
  });

  return {
    tokenRequests,
    userRequests,
    issued,
    /** Facebook で同意したときに戻り先へ付ける、認可のコードを出す */
    issueCode(user: FacebookUser): string {
      const code = randomHex(10);
      codes.set(code, user);
      return code;
    },
    /** このあと開かれるログインのダイアログの答えを決める。このあと開かれた回を返す */
    answerAuthorize(next: () => Record<string, string>): AuthorizeCall[] {
      answer = next;
      authorizeCalls = [];
      return authorizeCalls;
    },
    close(): Promise<void> {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

type FakeFacebook = Awaited<ReturnType<typeof startFakeFacebook>>;

/** Facebook のユーザー ID でログインした利用者（Auth の利用者 ID、メールアドレス、確かめた済みか） */
function facebookUsers(id: string): { userId: string; email: string; confirmed: boolean }[] {
  if (!/^[0-9]+$/.test(id)) throw new Error(`invalid Facebook user id: ${id}`);
  return runSql(
    `select u.id, coalesce(u.email, ''), u.email_confirmed_at is not null` +
      ` from auth.identities i join auth.users u on u.id = i.user_id` +
      ` where i.provider = 'facebook' and i.provider_id = '${id}' order by u.created_at`,
  )
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [userId = "", email = "", confirmed] = line.split("|");
      return { userId, email, confirmed: confirmed === "t" };
    });
}

/**
 * ブラウザが Supabase Auth の認可の入り口（facebook）を開いたら、その応答の転送先を、ブラウザから届く偽の
 * Facebook に書き換える
 */
async function routeAuthorizeToFakeFacebook(page: Page): Promise<void> {
  await page.route(
    (url) =>
      url.pathname === "/auth/v1/authorize" && url.searchParams.get("provider") === "facebook",
    async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      const location = response.headers()["location"] ?? "";
      // 偽の Facebook へ向かう転送だけを書き換える（ほかの応答はそのまま返し、テストの確かめで落とす）
      const rewritten = location.startsWith(`${FAKE_FACEBOOK_FOR_AUTH}/`)
        ? FAKE_FACEBOOK_FOR_BROWSER + location.slice(FAKE_FACEBOOK_FOR_AUTH.length)
        : location;
      await route.fulfill({ response, headers: { ...response.headers(), location: rewritten } });
    },
  );
}

async function pressFacebookButton(page: Page): Promise<void> {
  await page.goto("/login");
  await expect(page.getByText(OAUTH_DIVIDER_TEXT, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: FACEBOOK_LOGIN_TEXT.button }).click();
}

let fakeFacebook: FakeFacebook;
const usedUsers: FacebookUser[] = [];
/** テストの中で、メールのコードで登録した人として作った利用者 */
const createdUserIds: string[] = [];

test.beforeAll(async () => {
  fakeFacebook = await startFakeFacebook();
});

test.beforeEach(async ({ page }) => {
  await routeAuthorizeToFakeFacebook(page);
});

test.afterAll(async () => {
  const admin = adminClient();
  const userIds = new Set(createdUserIds);
  for (const user of usedUsers) {
    for (const { userId } of facebookUsers(user.id)) userIds.add(userId);
  }
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
  await fakeFacebook?.close();
});

test("Facebook で初めてログインすると、メールアドレスのない利用者ができて、メールアドレスの登録から始まる", async ({
  page,
}) => {
  // Facebook からメールアドレスを受け取れない人（電話番号だけで登録した人など）：/me の答えに email がない
  const user = newUser();
  usedUsers.push(user);
  const calls = fakeFacebook.answerAuthorize(() => ({ code: fakeFacebook.issueCode(user) }));

  await pressFacebookButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  await expect(page.getByRole("heading", { name: EMAIL_REGISTRATION_TEXT.title })).toBeVisible();

  // Supabase Auth がログインのダイアログに付けたもの（メールアドレスの権限〔email〕を求める）
  expect(calls).toHaveLength(1);
  const authorize = calls[0]!.query;
  expect(authorize.get("response_type")).toBe("code");
  expect(authorize.get("client_id")).toBe(CLIENT_ID);
  expect(authorize.get("redirect_uri")).toBe(callbackUrl());
  expect(authorize.get("scope")).toBe("email");
  expect(authorize.get("state")).toBeTruthy();

  // アクセストークンの発行：アプリの ID とシークレット、コードと戻り先
  const code = calls[0]!.answer.code;
  const accepted = fakeFacebook.tokenRequests.filter((r) => r.ok && r.form.get("code") === code);
  expect(accepted).toHaveLength(1);
  expect(accepted[0]!.form.get("redirect_uri")).toBe(callbackUrl());
  // 利用者情報は、発行したアクセストークンと appsecret_proof で取りに来る。受け取るのは、識別子（id）と
  // メールアドレス・姓名・表示名・プロフィール画像だけ（プライバシーポリシーの 1. と同じ）
  const userRequest = fakeFacebook.userRequests.find(
    (r) => r.ok && r.authorization === `Bearer ${fakeFacebook.issued.get(code ?? "")}`,
  );
  expect(userRequest?.fields.split(",").sort()).toEqual([
    "email",
    "first_name",
    "last_name",
    "name",
    "picture",
  ]);

  // Facebook のユーザー ID で紐づいた、メールアドレスのない利用者が1人できている
  const users = facebookUsers(user.id);
  expect(users).toEqual([{ userId: expect.any(String), email: "", confirmed: false }]);

  // もう一度ログインしても、同じ利用者のまま（新しく作らない）
  await page.context().clearCookies();
  await pressFacebookButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  expect(calls).toHaveLength(2);
  expect(facebookUsers(user.id)).toEqual(users);
});

test("Facebook からメールアドレスを受け取れれば、そのメールアドレスで登録され、同意の画面から始まる", async ({
  page,
}) => {
  const email = `facebook-e2e-${randomHex(6)}@example.com`;
  const user = newUser(email);
  usedUsers.push(user);
  fakeFacebook.answerAuthorize(() => ({ code: fakeFacebook.issueCode(user) }));

  await pressFacebookButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
  expect(facebookUsers(user.id)).toEqual([{ userId: expect.any(String), email, confirmed: true }]);
});

test("メールのコードで登録した人が、同じメールアドレスの Facebook で入ると、同じ利用者になる", async ({
  page,
}) => {
  // メールのコードで登録した人（メールアドレスは確かめ済み）
  const email = uniqueEmail("facebook-e2e-linked");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  createdUserIds.push(created.user.id);
  const user = newUser(email);
  usedUsers.push(user);
  fakeFacebook.answerAuthorize(() => ({ code: fakeFacebook.issueCode(user) }));

  await pressFacebookButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
  // Facebook の連携は、前からいる利用者に足される（新しい利用者を作らない）
  expect(facebookUsers(user.id)).toEqual([{ userId: created.user.id, email, confirmed: true }]);
});

test("Facebook の画面でキャンセルすると、何も知らせずにログインの画面へ戻る", async ({ page }) => {
  // Facebook の資料にあるキャンセルの戻り方（error_reason・error・error_description）に、付くことがあると
  // 言われる error_code も足す（Supabase Auth は相手の error_code を戻り先に付けない）
  const calls = fakeFacebook.answerAuthorize(() => ({
    error: "access_denied",
    error_reason: "user_denied",
    error_description: "Permissions error",
    error_code: "200",
  }));
  const tokenRequestsBefore = fakeFacebook.tokenRequests.length;

  await pressFacebookButton(page);
  // 戻り先（next）を付けたログインの画面に戻る。失敗の知らせは出さない
  await page.waitForURL(
    (url) => url.pathname === "/login" && url.searchParams.get("next") === PATHS.onboarding,
  );
  expect(new URL(page.url()).searchParams.has("error")).toBe(false);
  await expect(page.getByRole("button", { name: FACEBOOK_LOGIN_TEXT.button })).toBeVisible();
  for (const text of [
    FACEBOOK_LOGIN_TEXT.failed,
    FACEBOOK_LOGIN_TEXT.startFailed,
    OAUTH_FAILED_TEXT,
  ]) {
    await expect(page.getByText(text)).toHaveCount(0);
  }
  expect(calls).toHaveLength(1);
  expect(fakeFacebook.tokenRequests).toHaveLength(tokenRequestsBefore);
});

test("Facebook から戻ってもログインできなかったときは、Facebook でのログインに失敗したと知らせる", async ({
  page,
}) => {
  // 偽の Facebook が知らないコード（期限切れ・使用済みなど）：アクセストークンを発行できない
  fakeFacebook.answerAuthorize(() => ({ code: `unknown${randomHex(8)}` }));

  await pressFacebookButton(page);
  await page.waitForURL((url) => url.searchParams.get("error") === "oauth_failed");
  expect(new URL(page.url()).searchParams.get("via")).toBe("facebook");
  await expect(page.getByText(FACEBOOK_LOGIN_TEXT.failed)).toBeVisible();
});

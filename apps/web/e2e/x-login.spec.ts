import { createHash, randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import {
  EMAIL_REGISTRATION_TEXT,
  OAUTH_DIVIDER_TEXT,
  OAUTH_FAILED_TEXT,
  PATHS,
  X_LOGIN_TEXT,
} from "@sakini/shared";
import { adminClient, runSql, uniqueEmail } from "./helpers";

/**
 * X でのログイン（設計判断 213）。本物の X の代わりに偽の X を用意して、ログインの画面の「Xでログイン」から、
 * Supabase Auth の組み込みの x（OAuth 2.0 と PKCE）を通って戻るまでを確かめる。
 * - 偽の X は、手元に立てる小さなサーバー。Supabase Auth の x は、認可の画面と API（アクセストークンの発行と
 *   利用者情報）の行き先を、ひとつの url（supabase/config.toml の [auth.external.x]）で置き換えるので、
 *   決まった番号（24390）で待ち受ける。API は Supabase Auth（Docker のコンテナ）が host.docker.internal で呼ぶ
 * - ブラウザは host.docker.internal を引けないので、Supabase Auth の認可の入り口（/auth/v1/authorize）の応答だけを
 *   ブラウザの通信の差し替え（page.route）で受け、転送先（location）を 127.0.0.1 に書き換える。入り口はブラウザが
 *   最初に開く URL なので差し替えられる（Playwright は転送の先は差し替えない。line-login.spec.ts と同じ注意）
 */

/**
 * 偽の X の番号（supabase/config.toml の [auth.external.x] の url と同じにする）。外向きの通信に自動で割り当てる
 * 番号（一時ポート。Linux の既定は 32768〜60999）より下にする。その範囲にあると、ほかの通信がたまたま同じ番号を
 * 使っていて待ち受けを始められないことがある（CI で 54390 番が EADDRINUSE になった。facebook-login.spec.ts も同じ）
 */
const FAKE_X_PORT = 24390;
/** Supabase Auth のコンテナから見た偽の X（config.toml の url） */
const FAKE_X_FOR_AUTH = `http://host.docker.internal:${FAKE_X_PORT}`;
/** ブラウザから見た偽の X */
const FAKE_X_FOR_BROWSER = `http://127.0.0.1:${FAKE_X_PORT}`;
/** 偽の X のアプリ（X の開発者コンソールの Client ID・Client Secret にあたる。config.toml と同じ値） */
const CLIENT_ID = "sakini-local-fake-x";
const CLIENT_SECRET = "sakini-local-fake-x";

/** X の利用者（利用者情報の API の data。confirmed_email は、X で確かめたメールアドレスがあるときだけ） */
type XUser = {
  id: string;
  name: string;
  username: string;
  profile_image_url: string;
  created_at: string;
  confirmed_email?: string;
};

/** 偽の X が受けたアクセストークンの発行の要求（ok：発行したか） */
type TokenRequest = { authorization: string; form: URLSearchParams; ok: boolean };

/** 偽の X の認可の画面が開かれた回（query：Supabase Auth が付けたもの、answer：戻り先へ付けたもの） */
type AuthorizeCall = { query: URLSearchParams; answer: Record<string, string> };

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

/** X の利用者を作る（ユーザー ID は数字だけの19桁） */
function newUser(confirmedEmail?: string): XUser {
  const id = `${Date.now()}${randomInt(100_000, 1_000_000)}`;
  return {
    id,
    name: "エックスのテスト",
    username: `sakini_e2e_${randomHex(3)}`,
    profile_image_url: `https://pbs.twimg.com/profile_images/${id}/normal.jpg`,
    created_at: "2020-01-01T00:00:00.000Z",
    ...(confirmedEmail ? { confirmed_email: confirmedEmail } : {}),
  };
}

/** Supabase Auth の戻り先（X の開発者コンソールに登録するコールバック URL にあたる） */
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

/**
 * 偽の X（X の OAuth 2.0 と同じパスの、認可の画面・アクセストークンの発行・利用者情報の取得）。
 * 認可の画面は、テストで決めた答え（answerAuthorize）を付けて、すぐに戻り先（redirect_uri）へ返す。
 * アプリの Client ID とシークレットは、Basic 認証のヘッダーで受け取る（X の Web App は confidential client）。
 * 認可のコードは1回だけ使える
 */
async function startFakeX() {
  const codes = new Map<string, XUser>();
  const tokens = new Map<string, XUser>();
  /** 認可のコードごとに発行したアクセストークン */
  const issued = new Map<string, string>();
  const tokenRequests: TokenRequest[] = [];
  /** 利用者情報の取得（authorization：ヘッダー、fields：user.fields） */
  const userRequests: { authorization: string; fields: string }[] = [];
  /** 認可の画面への答え（テストごとに answerAuthorize で決める）と、開かれた回 */
  let answer: (() => Record<string, string>) | undefined;
  let authorizeCalls: AuthorizeCall[] = [];
  const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (req.method === "GET" && path === "/i/oauth2/authorize") {
      if (!answer) return sendJson(res, 500, { error: "server_error" });
      const call: AuthorizeCall = { query: url.searchParams, answer: answer() };
      authorizeCalls.push(call);
      // 同意なら code、キャンセルなら error を、state と一緒に戻り先へ付ける（OAuth 2.0 の決まり）
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      for (const [key, value] of Object.entries(call.answer)) back.searchParams.set(key, value);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      res.end();
      return;
    }
    if (req.method === "POST" && path === "/2/oauth2/token") {
      const form = new URLSearchParams(await readBody(req));
      const authorization = req.headers.authorization ?? "";
      const request: TokenRequest = { authorization, form, ok: false };
      tokenRequests.push(request);
      if (authorization !== basic) {
        return sendJson(res, 401, { error: "invalid_client", error_description: "invalid client" });
      }
      const code = form.get("code") ?? "";
      const user = codes.get(code);
      if (form.get("grant_type") !== "authorization_code" || !user) {
        return sendJson(res, 400, { error: "invalid_request", error_description: "invalid code" });
      }
      codes.delete(code);
      const accessToken = randomHex(24);
      tokens.set(accessToken, user);
      issued.set(code, accessToken);
      request.ok = true;
      return sendJson(res, 200, {
        token_type: "bearer",
        expires_in: 7200,
        access_token: accessToken,
        scope: "users.email tweet.read users.read offline.access",
        refresh_token: randomHex(24),
      });
    }
    if (req.method === "GET" && path === "/2/users/me") {
      const authorization = req.headers.authorization ?? "";
      userRequests.push({ authorization, fields: url.searchParams.get("user.fields") ?? "" });
      const user = tokens.get(authorization.replace(/^Bearer /, ""));
      if (!user) return sendJson(res, 401, { title: "Unauthorized", status: 401 });
      return sendJson(res, 200, { data: user });
    }
    sendJson(res, 404, { error: "not_found" });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => sendJson(res, 500, { error: "server_error" }));
  });
  // ブラウザ（手元）と Supabase Auth のコンテナの両方から呼ばれるので、手元のすべての宛先で待ち受ける
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(FAKE_X_PORT, "0.0.0.0", resolve);
  });

  return {
    tokenRequests,
    userRequests,
    issued,
    /** X で同意したときに戻り先へ付ける、認可のコードを出す */
    issueCode(user: XUser): string {
      const code = randomHex(10);
      codes.set(code, user);
      return code;
    },
    /** このあと開かれる認可の画面の答えを決める。このあと開かれた回を返す */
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

type FakeX = Awaited<ReturnType<typeof startFakeX>>;

/** X のユーザー ID でログインした利用者（Auth の利用者 ID、メールアドレス、確かめた済みか） */
function xUsers(id: string): { userId: string; email: string; confirmed: boolean }[] {
  if (!/^[0-9]+$/.test(id)) throw new Error(`invalid X user id: ${id}`);
  return runSql(
    `select u.id, coalesce(u.email, ''), u.email_confirmed_at is not null` +
      ` from auth.identities i join auth.users u on u.id = i.user_id` +
      ` where i.provider = 'x' and i.provider_id = '${id}' order by u.created_at`,
  )
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [userId = "", email = "", confirmed] = line.split("|");
      return { userId, email, confirmed: confirmed === "t" };
    });
}

/**
 * ブラウザが Supabase Auth の認可の入り口（x）を開いたら、その応答の転送先を、ブラウザから届く偽の X に書き換える
 */
async function routeAuthorizeToFakeX(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === "/auth/v1/authorize" && url.searchParams.get("provider") === "x",
    async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      const location = response.headers()["location"] ?? "";
      // 偽の X へ向かう転送だけを書き換える（ほかの応答はそのまま返し、テストの確かめで落とす）
      const rewritten = location.startsWith(`${FAKE_X_FOR_AUTH}/`)
        ? FAKE_X_FOR_BROWSER + location.slice(FAKE_X_FOR_AUTH.length)
        : location;
      await route.fulfill({ response, headers: { ...response.headers(), location: rewritten } });
    },
  );
}

async function pressXButton(page: Page): Promise<void> {
  await page.goto("/login");
  await expect(page.getByText(OAUTH_DIVIDER_TEXT, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: X_LOGIN_TEXT.button }).click();
}

let fakeX: FakeX;
const usedUsers: XUser[] = [];
/** テストの中で、メールのコードで登録した人として作った利用者 */
const createdUserIds: string[] = [];

test.beforeAll(async () => {
  fakeX = await startFakeX();
});

test.beforeEach(async ({ page }) => {
  await routeAuthorizeToFakeX(page);
});

test.afterAll(async () => {
  const admin = adminClient();
  const userIds = new Set(createdUserIds);
  for (const user of usedUsers) {
    for (const { userId } of xUsers(user.id)) userIds.add(userId);
  }
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
  await fakeX?.close();
});

test("X で初めてログインすると、メールアドレスのない利用者ができて、メールアドレスの登録から始まる", async ({
  page,
}) => {
  // X にメールアドレスを登録していない（確かめていない）人：利用者情報に confirmed_email がない
  const user = newUser();
  usedUsers.push(user);
  const calls = fakeX.answerAuthorize(() => ({ code: fakeX.issueCode(user) }));

  await pressXButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  await expect(page.getByRole("heading", { name: EMAIL_REGISTRATION_TEXT.title })).toBeVisible();

  // Supabase Auth が X の認可の画面に付けたもの（OAuth 2.0。PKCE は S256。メールアドレスのスコープも求める）
  expect(calls).toHaveLength(1);
  const authorize = calls[0]!.query;
  expect(authorize.get("response_type")).toBe("code");
  expect(authorize.get("client_id")).toBe(CLIENT_ID);
  expect(authorize.get("redirect_uri")).toBe(callbackUrl());
  expect(authorize.get("scope")?.split(" ").sort()).toEqual([
    "offline.access",
    "tweet.read",
    "users.email",
    "users.read",
  ]);
  expect(authorize.get("state")).toBeTruthy();
  expect(authorize.get("code_challenge_method")).toBe("S256");

  // アクセストークンの発行：Basic 認証、コードと戻り先、PKCE の code_verifier（code_challenge と対）
  const code = calls[0]!.answer.code;
  const accepted = fakeX.tokenRequests.filter((r) => r.ok && r.form.get("code") === code);
  expect(accepted).toHaveLength(1);
  const form = accepted[0]!.form;
  expect(form.get("grant_type")).toBe("authorization_code");
  expect(form.get("redirect_uri")).toBe(callbackUrl());
  const verifier = form.get("code_verifier") ?? "";
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    authorize.get("code_challenge"),
  );
  // 利用者情報は、発行したアクセストークンで取りに来る（確かめたメールアドレスも求める）
  const userRequest = fakeX.userRequests.find(
    (r) => r.authorization === `Bearer ${fakeX.issued.get(code ?? "")}`,
  );
  expect(userRequest?.fields.split(",")).toContain("confirmed_email");

  // X のユーザー ID で紐づいた、メールアドレスのない利用者が1人できている
  const users = xUsers(user.id);
  expect(users).toEqual([{ userId: expect.any(String), email: "", confirmed: false }]);

  // もう一度ログインしても、同じ利用者のまま（新しく作らない）
  await page.context().clearCookies();
  await pressXButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  expect(calls).toHaveLength(2);
  expect(xUsers(user.id)).toEqual(users);
});

test("X で確かめたメールアドレスがあれば、そのメールアドレスで登録され、同意の画面から始まる", async ({
  page,
}) => {
  const email = `x-e2e-${randomHex(6)}@example.com`;
  const user = newUser(email);
  usedUsers.push(user);
  fakeX.answerAuthorize(() => ({ code: fakeX.issueCode(user) }));

  await pressXButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
  expect(xUsers(user.id)).toEqual([{ userId: expect.any(String), email, confirmed: true }]);
});

test("メールのコードで登録した人が、同じメールアドレスを確かめた X で入ると、同じ利用者になる", async ({
  page,
}) => {
  // メールのコードで登録した人（メールアドレスは確かめ済み）
  const email = uniqueEmail("x-e2e-linked");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  createdUserIds.push(created.user.id);
  const user = newUser(email);
  usedUsers.push(user);
  fakeX.answerAuthorize(() => ({ code: fakeX.issueCode(user) }));

  await pressXButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.consent);
  // X の連携は、前からいる利用者に足される（新しい利用者を作らない）
  expect(xUsers(user.id)).toEqual([{ userId: created.user.id, email, confirmed: true }]);
});

test("X の画面でキャンセルすると、何も知らせずにログインの画面へ戻る", async ({ page }) => {
  const calls = fakeX.answerAuthorize(() => ({ error: "access_denied" }));
  const tokenRequestsBefore = fakeX.tokenRequests.length;

  await pressXButton(page);
  // 戻り先（next）を付けたログインの画面に戻る。失敗の知らせは出さない
  await page.waitForURL(
    (url) => url.pathname === "/login" && url.searchParams.get("next") === PATHS.onboarding,
  );
  expect(new URL(page.url()).searchParams.has("error")).toBe(false);
  await expect(page.getByRole("button", { name: X_LOGIN_TEXT.button })).toBeVisible();
  for (const text of [X_LOGIN_TEXT.failed, X_LOGIN_TEXT.startFailed, OAUTH_FAILED_TEXT]) {
    await expect(page.getByText(text)).toHaveCount(0);
  }
  expect(calls).toHaveLength(1);
  expect(fakeX.tokenRequests).toHaveLength(tokenRequestsBefore);
});

test("X から戻ってもログインできなかったときは、X でのログインに失敗したと知らせる", async ({
  page,
}) => {
  // 偽の X が知らないコード（期限切れ・使用済みなど）：アクセストークンを発行できない
  fakeX.answerAuthorize(() => ({ code: `unknown${randomHex(8)}` }));

  await pressXButton(page);
  await page.waitForURL((url) => url.searchParams.get("error") === "oauth_failed");
  expect(new URL(page.url()).searchParams.get("via")).toBe("x");
  await expect(page.getByText(X_LOGIN_TEXT.failed)).toBeVisible();
});

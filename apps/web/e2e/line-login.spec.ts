import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import {
  EMAIL_REGISTRATION_TEXT,
  LAST_LOGIN_COOKIE,
  LAST_LOGIN_TEXT,
  LINE_LOGIN_TEXT,
  OAUTH_DIVIDER_TEXT,
  OAUTH_FAILED_TEXT,
  PATHS,
} from "@sakini/shared";
import { adminClient, runSql, runSqlAsAuthAdmin } from "./helpers";

/**
 * LINE でのログイン（設計判断 212）。本物の LINE の代わりに偽の LINE を用意して、ログインの画面の「LINEでログイン」
 * から、Supabase Auth のカスタム連携（custom:line。OAuth2 と PKCE）を通って戻るまでを確かめる。
 * - 偽の LINE は、手元に立てる小さなサーバー。LINE の認可の画面（ログインと同意）は、ブラウザが 127.0.0.1 で開き、
 *   すぐに Supabase Auth の戻り先へ返す。アクセストークンの発行と利用者情報の API は、Supabase Auth（Docker の
 *   コンテナ）が host.docker.internal で呼ぶ
 * - 認可の画面は Supabase Auth の転送（302）の先なので、ブラウザの通信の差し替え（page.route）では受けられない
 *   （Playwright は転送の先を差し替えない。手元の Chromium では通っても、CI の headless shell では本当に開きに行く）
 * - Supabase Auth のカスタム連携の表（auth.custom_oauth_providers）には、URL を https に限る制約（CHECK）がある。
 *   手元の偽の LINE は http なので、行を入れる間だけ制約を外し、入っている行を確かめない形（NOT VALID）で付け直す。
 *   終わったら行を消して、制約を元どおり確かめる（VALIDATE）。Supabase Auth は、ログインのときには URL の形を確かめない
 */

/** 偽の LINE のチャネル（LINE Developers のチャネル ID・チャネルシークレットにあたる） */
const CHANNEL_ID = "2000000001";
const CHANNEL_SECRET = "e2e-fake-line-channel-secret";
/** https に限る制約のうち、偽の LINE（http）のために外すもの */
const HTTPS_CHECKS = [
  "custom_oauth_providers_authorization_url_https",
  "custom_oauth_providers_token_url_https",
  "custom_oauth_providers_userinfo_url_https",
];

/** LINE の利用者（利用者情報の API が返すもの。ユーザー ID は U と16進数32桁） */
type LineProfile = { sub: string; name: string; picture: string };

/** 偽の LINE が受けたアクセストークンの発行の要求（ok：発行したか） */
type TokenRequest = { form: URLSearchParams; ok: boolean };

/** 偽の LINE の認可の画面が開かれた回（query：Supabase Auth が付けたもの、answer：戻り先へ付けたもの） */
type AuthorizeCall = { query: URLSearchParams; answer: Record<string, string> };

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

function newProfile(): LineProfile {
  const sub = `U${randomHex(16)}`;
  return { sub, name: "ラインのテスト", picture: `https://profile.line-scdn.net/${sub}` };
}

/** Supabase Auth の戻り先（LINE のチャネルに登録するコールバック URL にあたる） */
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
 * 偽の LINE（LINE ログイン v2.1 と同じパスの、認可の画面・アクセストークンの発行・利用者情報の取得）。
 * 認可の画面は、テストで決めた答え（answerAuthorize）を付けて、すぐに戻り先（redirect_uri）へ返す。
 * チャネル ID とシークレットは、リクエストの本文（client_id・client_secret）で受け取る。Supabase Auth は
 * まず Basic 認証のヘッダーで送り、断られたら本文で送り直す。認可のコードは1回だけ使える
 */
async function startFakeLine() {
  const codes = new Map<string, LineProfile>();
  const tokens = new Map<string, LineProfile>();
  /** 認可のコードごとに発行したアクセストークン */
  const issued = new Map<string, string>();
  const tokenRequests: TokenRequest[] = [];
  const userinfoAuthorizations: string[] = [];
  /** 認可の画面への答え（テストごとに answerAuthorize で決める）と、開かれた回 */
  let answer: (() => Record<string, string>) | undefined;
  let authorizeCalls: AuthorizeCall[] = [];

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (req.method === "GET" && path === "/oauth2/v2.1/authorize") {
      if (!answer) return sendJson(res, 500, { error: "server_error" });
      const call: AuthorizeCall = { query: url.searchParams, answer: answer() };
      authorizeCalls.push(call);
      // LINE と同じく、同意なら code、キャンセルなら error と error_description を、state と一緒に戻り先へ付ける
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      for (const [key, value] of Object.entries(call.answer)) back.searchParams.set(key, value);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      res.end();
      return;
    }
    if (req.method === "POST" && path === "/oauth2/v2.1/token") {
      const form = new URLSearchParams(await readBody(req));
      const request: TokenRequest = { form, ok: false };
      tokenRequests.push(request);
      if (form.get("client_id") !== CHANNEL_ID || form.get("client_secret") !== CHANNEL_SECRET) {
        return sendJson(res, 400, { error: "invalid_client", error_description: "invalid client" });
      }
      const code = form.get("code") ?? "";
      const profile = codes.get(code);
      if (form.get("grant_type") !== "authorization_code" || !profile) {
        return sendJson(res, 400, { error: "invalid_grant", error_description: "invalid code" });
      }
      codes.delete(code);
      const accessToken = randomHex(24);
      tokens.set(accessToken, profile);
      issued.set(code, accessToken);
      request.ok = true;
      return sendJson(res, 200, {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: 2_592_000,
        refresh_token: randomHex(24),
        scope: "openid profile",
      });
    }
    if (req.method === "GET" && path === "/oauth2/v2.1/userinfo") {
      const authorization = req.headers.authorization ?? "";
      userinfoAuthorizations.push(authorization);
      const profile = tokens.get(authorization.replace(/^Bearer /, ""));
      if (!profile) return sendJson(res, 401, { error: "invalid_token" });
      return sendJson(res, 200, profile);
    }
    sendJson(res, 404, { error: "not_found" });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => sendJson(res, 500, { error: "server_error" }));
  });
  // ブラウザ（手元）と Supabase Auth のコンテナの両方から呼ばれるので、手元のすべての宛先で待ち受ける
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    /** ブラウザから見た、偽の LINE の場所（認可の画面） */
    browserBase: `http://127.0.0.1:${port}/oauth2/v2.1`,
    /** Supabase Auth のコンテナから見た、偽の LINE の場所（アクセストークンの発行と利用者情報の API） */
    apiBase: `http://host.docker.internal:${port}/oauth2/v2.1`,
    tokenRequests,
    userinfoAuthorizations,
    issued,
    /** LINE で同意したときに戻り先へ付ける、認可のコードを出す */
    issueCode(profile: LineProfile): string {
      const code = randomHex(10);
      codes.set(code, profile);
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

type FakeLine = Awaited<ReturnType<typeof startFakeLine>>;

/**
 * Supabase Auth に LINE（custom:line）を偽の LINE で登録する。https に限る制約は、同じトランザクションの中で
 * 外して行を入れ、NOT VALID で付け直す（前の実行が途中で止まって残った行は消してから入れる）
 */
function registerFakeLine({ browserBase, apiBase }: FakeLine): void {
  const names = HTTPS_CHECKS.map((name) => `'${name}'`).join(", ");
  runSqlAsAuthAdmin(`
    do $$
    declare
      names text[];
      defs text[];
    begin
      delete from auth.custom_oauth_providers
       where identifier = 'custom:line' and client_id = '${CHANNEL_ID}';
      select array_agg(conname order by conname),
             array_agg(regexp_replace(pg_get_constraintdef(oid), '\\s+NOT VALID$', '') order by conname)
        into names, defs
        from pg_constraint
       where conrelid = 'auth.custom_oauth_providers'::regclass and conname in (${names});
      for i in 1 .. coalesce(array_length(names, 1), 0) loop
        execute format('alter table auth.custom_oauth_providers drop constraint %I', names[i]);
      end loop;
      insert into auth.custom_oauth_providers
        (provider_type, identifier, name, client_id, client_secret, scopes, pkce_enabled,
         email_optional, authorization_url, token_url, userinfo_url)
      values
        ('oauth2', 'custom:line', 'LINE', '${CHANNEL_ID}', '${CHANNEL_SECRET}',
         array['openid', 'profile'], true, true, '${browserBase}/authorize',
         '${apiBase}/token', '${apiBase}/userinfo');
      for i in 1 .. coalesce(array_length(names, 1), 0) loop
        execute format('alter table auth.custom_oauth_providers add constraint %I %s not valid',
                       names[i], defs[i]);
      end loop;
    end $$;
  `);
}

/** 偽の LINE の登録を消し、https に限る制約を元どおり確かめる */
function unregisterFakeLine(): void {
  const names = HTTPS_CHECKS.map((name) => `'${name}'`).join(", ");
  runSqlAsAuthAdmin(`
    delete from auth.custom_oauth_providers
     where identifier = 'custom:line' and client_id = '${CHANNEL_ID}';
    do $$
    declare
      name text;
    begin
      for name in
        select conname from pg_constraint
         where conrelid = 'auth.custom_oauth_providers'::regclass
           and conname in (${names}) and not convalidated
      loop
        execute format('alter table auth.custom_oauth_providers validate constraint %I', name);
      end loop;
    end $$;
  `);
}

/** LINE のユーザー ID でログインした利用者（Auth の利用者 ID と、メールアドレスがないか） */
function lineUsers(sub: string): { userId: string; noEmail: boolean }[] {
  if (!/^U[0-9a-f]{32}$/.test(sub)) throw new Error(`invalid LINE user id: ${sub}`);
  return runSql(
    `select u.id, u.email is null from auth.identities i join auth.users u on u.id = i.user_id` +
      ` where i.provider = 'custom:line' and i.provider_id = '${sub}' order by u.created_at`,
  )
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [userId = "", noEmail] = line.split("|");
      return { userId, noEmail: noEmail === "t" };
    });
}

async function pressLineButton(page: Page): Promise<void> {
  await page.goto("/login");
  await expect(page.getByText(OAUTH_DIVIDER_TEXT, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: LINE_LOGIN_TEXT.button }).click();
}

let fakeLine: FakeLine;
const usedProfiles: LineProfile[] = [];

test.beforeAll(async () => {
  fakeLine = await startFakeLine();
  registerFakeLine(fakeLine);
});

test.afterAll(async () => {
  const admin = adminClient();
  for (const profile of usedProfiles) {
    for (const { userId } of lineUsers(profile.sub)) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw error;
    }
  }
  unregisterFakeLine();
  await fakeLine?.close();
});

test("LINE で初めてログインすると、メールアドレスのない利用者ができて、メールアドレスの登録から始まる", async ({
  page,
}) => {
  const profile = newProfile();
  usedProfiles.push(profile);
  const calls = fakeLine.answerAuthorize(() => ({ code: fakeLine.issueCode(profile) }));

  await pressLineButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  await expect(page.getByRole("heading", { name: EMAIL_REGISTRATION_TEXT.title })).toBeVisible();

  // Supabase Auth が LINE の認可の画面に付けたもの（LINE ログイン v2.1。PKCE は S256）
  expect(calls).toHaveLength(1);
  const authorize = calls[0]!.query;
  expect(authorize.get("response_type")).toBe("code");
  expect(authorize.get("client_id")).toBe(CHANNEL_ID);
  expect(authorize.get("redirect_uri")).toBe(callbackUrl());
  expect(authorize.get("scope")).toBe("openid profile");
  expect(authorize.get("state")).toBeTruthy();
  expect(authorize.get("code_challenge_method")).toBe("S256");

  // アクセストークンの発行：チャネル ID・シークレット、コードと戻り先、PKCE の code_verifier（code_challenge と対）
  const code = calls[0]!.answer.code;
  const accepted = fakeLine.tokenRequests.filter((r) => r.ok && r.form.get("code") === code);
  expect(accepted).toHaveLength(1);
  const form = accepted[0]!.form;
  expect(form.get("grant_type")).toBe("authorization_code");
  expect(form.get("redirect_uri")).toBe(callbackUrl());
  const verifier = form.get("code_verifier") ?? "";
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    authorize.get("code_challenge"),
  );
  // 利用者情報は、発行したアクセストークンで取りに来る
  expect(fakeLine.userinfoAuthorizations).toContain(`Bearer ${fakeLine.issued.get(code ?? "")}`);

  // LINE のユーザー ID で紐づいた、メールアドレスのない利用者が1人できている
  const users = lineUsers(profile.sub);
  expect(users).toEqual([{ userId: expect.any(String), noEmail: true }]);

  // もう一度ログインしても、同じ利用者のまま（新しく作らない）
  await page.context().clearCookies();
  await pressLineButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  expect(calls).toHaveLength(2);
  expect(lineUsers(profile.sub)).toEqual(users);
});

test("LINE の画面でキャンセルすると、何も知らせずにログインの画面へ戻る", async ({ page }) => {
  const calls = fakeLine.answerAuthorize(() => ({
    error: "ACCESS_DENIED",
    error_description: "The resource owner denied the request.",
  }));
  const tokenRequestsBefore = fakeLine.tokenRequests.length;

  await pressLineButton(page);
  // 戻り先（next）を付けたログインの画面に戻る。失敗の知らせは出さない
  await page.waitForURL(
    (url) => url.pathname === "/login" && url.searchParams.get("next") === PATHS.onboarding,
  );
  expect(new URL(page.url()).searchParams.has("error")).toBe(false);
  await expect(page.getByRole("button", { name: LINE_LOGIN_TEXT.button })).toBeVisible();
  for (const text of [LINE_LOGIN_TEXT.failed, LINE_LOGIN_TEXT.startFailed, OAUTH_FAILED_TEXT]) {
    await expect(page.getByText(text)).toHaveCount(0);
  }
  expect(calls).toHaveLength(1);
  expect(fakeLine.tokenRequests).toHaveLength(tokenRequestsBefore);
});

test("LINE から戻ってもログインできなかったときは、LINE でのログインに失敗したと知らせる", async ({
  page,
}) => {
  // 偽の LINE が知らないコード（期限切れ・使用済みなど）：アクセストークンを発行できない
  fakeLine.answerAuthorize(() => ({ code: `unknown${randomHex(8)}` }));

  await pressLineButton(page);
  await page.waitForURL((url) => url.searchParams.get("error") === "oauth_failed");
  expect(new URL(page.url()).searchParams.get("via")).toBe("line");
  await expect(page.getByText(LINE_LOGIN_TEXT.failed)).toBeVisible();
});

test("LINE から戻ると前回の方法を覚え、前回と違う方法なら、メールアドレスの登録の画面で注意を出す（設計判断 216）", async ({
  page,
  baseURL,
}) => {
  const profile = newProfile();
  usedProfiles.push(profile);
  fakeLine.answerAuthorize(() => ({ code: fakeLine.issueCode(profile) }));
  // 前回はメールアドレスでログインしていた（このブラウザの Cookie）
  await page
    .context()
    .addCookies([
      { name: LAST_LOGIN_COOKIE, value: "email", url: baseURL ?? "http://localhost:3000" },
    ]);

  await pressLineButton(page);
  await page.waitForURL((url) => url.pathname === PATHS.email);
  await expect(page.getByText(LAST_LOGIN_TEXT.otherAccount("email"))).toBeVisible();
  await expect(
    page.getByRole("button", { name: LAST_LOGIN_TEXT.switchBack("email") }),
  ).toBeVisible();
  const cookie = (await page.context().cookies()).find((c) => c.name === LAST_LOGIN_COOKIE);
  expect(cookie?.value).toBe("line.email");
  expect(cookie?.httpOnly).toBe(false);
});

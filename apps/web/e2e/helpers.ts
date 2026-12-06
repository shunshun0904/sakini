import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import {
  LOGIN_CODE_DIGITS,
  LOGIN_LINK_TEXT,
  TERMS_VERSION,
  type ServicePhase,
} from "@sakini/shared";

const PHOTO_FIXTURE = fileURLToPath(new URL("./fixtures/sample-photo.jpg", import.meta.url));

/** ローカルの Mailpit（Supabase の local_smtp）の API */
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

type MailSummary = { ID: string; Subject: string; To: { Address: string }[]; Created: string };

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/**
 * テストの利用者ごとに違う姓（年齢確認の書類のとおりのお名前）。ほかのテストの利用者と
 * 「同じ人の可能性」（設計判断 188）にならないように、ランダムなローマ字で作る（数字は使えない）
 */
export function uniqueFamilyName(): string {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  let name = "Test";
  for (let i = 0; i < 12; i += 1) name += letters[Math.floor(Math.random() * letters.length)];
  return name;
}

/** 指定の宛先・件名のメールが届くまで待ち、本文（HTML とテキスト）を返す */
export async function waitForMail(
  to: string,
  subjectIncludes: string,
): Promise<{ html: string; text: string }> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const body = (await res.json()) as { messages: MailSummary[] };
    const hit = body.messages.find((m) => m.Subject.includes(subjectIncludes));
    if (hit) {
      const detail = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as {
        HTML: string;
        Text: string;
      };
      return { html: detail.HTML ?? "", text: detail.Text ?? "" };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`mail not found: to=${to} subject~=${subjectIncludes}`);
}

/** メールのログインリンク（/auth/confirm?token_hash=…）を取り出す */
export function extractLoginLink(html: string): string {
  const match = /href="([^"]*\/auth\/confirm\?[^"]+)"/.exec(html);
  if (!match?.[1]) throw new Error("login link not found");
  return match[1].replaceAll("&amp;", "&");
}

/** メールの確認コード（8桁。設計判断 183）を取り出す */
export function extractLoginCode(html: string): string {
  const text = html.replace(/<[^>]+>/g, " ");
  const match = new RegExp(`(?<!\\d)(\\d{${LOGIN_CODE_DIGITS}})(?!\\d)`).exec(text);
  if (!match?.[1]) throw new Error("login code not found");
  return match[1];
}

/**
 * メールアドレスでログインする（メールのリンクを開き、開いた画面のボタンを押す。
 * ボタンを押すと、ブラウザが Supabase に確かめてから移る。設計判断 183）
 */
export async function loginWithEmail(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByRole("button", { name: "ログイン用のリンクを送る" }).click();
  await expect(page.getByText("メールを送りました")).toBeVisible();
  const mail = await waitForMail(email, "ログイン用のリンク");
  await page.goto(extractLoginLink(mail.html));
  await page.getByRole("button", { name: LOGIN_LINK_TEXT.loginButton }).click();
  await page.waitForURL((url) => url.pathname !== "/auth/confirm");
}

/** ローカルの Supabase の DB（scripts/db-test.sh と同じ）と、そのコンテナ（config.toml の project_id が sakini） */
const DB_URL = process.env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const DB_CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_sakini";

function psqlArgs(sql: string): string[] {
  return ["-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", sql];
}

/**
 * ローカルの Supabase の DB で SQL を流す（Auth の利用者など、API では変えられないものをテストの準備で変える）。
 * 手元に psql がなければ、DB のコンテナの中の psql を使う
 */
export function runSql(sql: string): string {
  const args = psqlArgs(sql);
  try {
    return execFileSync("psql", [DB_URL, ...args], { encoding: "utf8" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return execFileSync(
      "docker",
      ["exec", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", ...args],
      { encoding: "utf8" },
    );
  }
}

/**
 * Auth のテーブルの持ち主（supabase_auth_admin）として SQL を流す。Auth のテーブルの定義に触れるテスト
 * （line-login.spec.ts の偽の LINE）だけで使う。ローカルの Supabase は、どのロールも postgres と同じパスワード
 */
export function runSqlAsAuthAdmin(sql: string): string {
  const url = new URL(DB_URL);
  url.username = "supabase_auth_admin";
  const args = psqlArgs(sql);
  try {
    return execFileSync("psql", [url.toString(), ...args], { encoding: "utf8" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    // コンテナの中のソケットは postgres しか入れない（peer 認証）ので、パスワードで TCP からつなぐ
    return execFileSync(
      "docker",
      [
        "exec",
        "-e",
        `PGPASSWORD=${decodeURIComponent(url.password)}`,
        DB_CONTAINER,
        "psql",
        "-h",
        "127.0.0.1",
        "-U",
        url.username,
        "-d",
        "postgres",
        ...args,
      ],
      { encoding: "utf8" },
    );
  }
}

/**
 * LINE・X などのログインで入った人と同じ、メールアドレスのない利用者にする（設計判断 211）。
 * メールでログインしたあとに、Auth の利用者からメールアドレスとメールのログインの紐づけを外す。ログインの状態
 * （Cookie）はそのまま使える（LINE でのログインそのものは、line-login.spec.ts が偽の LINE で確かめる）
 */
export function dropEmail(userId: string): void {
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error(`invalid user id: ${userId}`);
  runSql(
    `update auth.users set email = null, email_confirmed_at = null where id = '${userId}';` +
      ` delete from auth.identities where user_id = '${userId}' and provider = 'email';`,
  );
}

/** service role の Supabase クライアント（テストの確認用） */
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY が必要です");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function findUserId(email: string): Promise<string> {
  const admin = adminClient();
  for (let page = 1; page < 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const user = data.users.find((u) => u.email === email);
    if (user) return user.id;
    if (data.users.length < 200) break;
  }
  throw new Error(`user not found: ${email}`);
}

/** 運営者ロールの利用者を用意する（scripts/create-operator.mjs と同じ処理） */
export async function ensureOperator(email: string): Promise<void> {
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { role: "operator" },
  });
  if (error && !/already been registered|already exists/i.test(error.message)) throw error;
  if (!data.user) {
    const id = await findUserId(email);
    await admin.auth.admin.updateUserById(id, { app_metadata: { role: "operator" } });
  }
}

/** E2E の運営者 */
export const OPERATOR_EMAIL = "ops-e2e@example.com";

/** Base32（RFC 4648）を復号する（認証アプリのキーの形式） */
function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error(`invalid base32 character: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** 認証アプリと同じ6桁のコード（TOTP、RFC 6238：SHA-1、30秒） */
export function totpCode(secret: string, now: number = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * 運営者を用意し、登録済みの認証アプリを消す（前の実行で登録したキーは残っていないため、毎回登録からやり直す）。
 */
export async function resetOperator(email: string = OPERATOR_EMAIL): Promise<void> {
  await ensureOperator(email);
  const admin = adminClient();
  const userId = await findUserId(email);
  const { data: factors, error } = await admin.auth.admin.mfa.listFactors({ userId });
  if (error) throw error;
  for (const factor of factors?.factors ?? []) {
    await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId });
  }
}

/** 運営者としてログインし、二要素認証まで済ませる */
export async function loginAsOperator(page: Page, email: string = OPERATOR_EMAIL): Promise<void> {
  await resetOperator(email);
  await loginWithEmail(page, email);
  await completeOperatorMfa(page);
}

/** ログイン済みの運営者が、認証アプリを登録して二要素認証を済ませる */
export async function completeOperatorMfa(page: Page): Promise<void> {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/operator\/mfa$/);
  const secret = (await page.getByTestId("totp-secret").textContent())?.trim() ?? "";
  expect(secret).not.toBe("");
  // 30秒の切り替わりの直前なら、次のコードになるまで待つ
  const remaining = 30_000 - (Date.now() % 30_000);
  if (remaining < 3_000) await page.waitForTimeout(remaining + 500);
  await page.getByLabel(/^確認コード/).fill(totpCode(secret));
  await page.getByRole("button", { name: "確認する" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

/** fieldset（legend）の中の選択肢を選ぶ */
export async function choose(page: Page, legend: RegExp, label: string): Promise<void> {
  await page.getByRole("group", { name: legend }).getByLabel(label, { exact: true }).check();
}

/** 年齢確認の申請の「お名前（書類のとおり）」を入れる（設計判断 188）。入れた姓を返す */
export async function fillAgeName(
  page: Page,
  familyName: string = uniqueFamilyName(),
  givenName = "",
): Promise<string> {
  const names = page.getByRole("group", { name: /^お名前/ });
  await names.getByLabel(/^姓/).fill(familyName);
  if (givenName) await names.getByLabel(/^名/).fill(givenName);
  return familyName;
}

/**
 * サービスの段階を DB に直接設定する。E2E はふだん正式公開（料金あり）で流し（global-setup.ts）、
 * 段階を変えるテストは終わったら正式公開に戻す。
 */
export async function setServicePhase(phase: ServicePhase): Promise<void> {
  const { error } = await adminClient()
    .from("service_settings")
    .update({ value: phase })
    .eq("key", "service_phase");
  if (error) throw error;
}

/** プロフィールの写真を1枚登録する（保存先に置き、審査の状態を決める）。写真の ID を返す */
export async function addPhoto(
  userId: string,
  reviewStatus: "pending" | "approved",
  name = "face",
): Promise<string> {
  const admin = adminClient();
  const path = `${userId}/${name}.jpg`;
  const { error: uploadError } = await admin.storage
    .from("photos")
    .upload(path, readFileSync(PHOTO_FIXTURE), { contentType: "image/jpeg", upsert: true });
  if (uploadError) throw uploadError;
  const { data, error } = await admin
    .from("photos")
    .insert({ user_id: userId, storage_path: path, review_status: reviewStatus })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

/** 利用中の会員にする（年齢確認・質問票・あなたのAIまで済んだ状態。女性には承認済みの写真も1枚付ける） */
export async function completeMember(
  id: string,
  name: string,
  gender: "female" | "male",
): Promise<void> {
  const admin = adminClient();
  const now = new Date().toISOString();
  const seeking = gender === "female" ? "male" : "female";
  if (gender === "female") await addPhoto(id, "approved");
  const { error } = await admin
    .from("profiles")
    .update({
      display_name: name,
      gender,
      seeking_gender: seeking,
      birth_date: "1993-03-03",
      prefecture: "13",
      status: "active",
      consented_at: now,
      terms_version: TERMS_VERSION,
      questionnaire_completed_at: now,
      age_verified_at: now,
    })
    .eq("user_id", id);
  if (error) throw error;
  const { error: personaError } = await admin.rpc("create_persona_version", {
    p_user_id: id,
    p_persona_text: `${name}さんの代わりに話すAIです。`,
    p_hard_constraints: { gender, seeking_gender: seeking, prefectures: ["13"] },
    p_style: { tone: "polite", interests: ["travel"] },
    p_generator_name: "template",
    p_generator_version: "0.1.0",
  });
  if (personaError) throw personaError;
}

/** 質問票の回答の例（すべての必須の設問に答えたもの。画面の操作は onboarding.spec.ts で確かめている） */
export const SAMPLE_ANSWERS = {
  display_name: "ひより",
  gender: "female",
  seeking_gender: "male",
  occupation: "employee",
  marital_history: "never",
  has_children: "none",
  smoking: "never",
  drinking: "sometimes",
  holidays: "weekends",
  interests: ["travel", "gourmet", "art"],
  self_intro: "都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。",
  partner_age_range: { min: 28, max: 40 },
  partner_prefectures: ["13", "14"],
  partner_smoking: "prefer_non_smoker",
  wants_children: "yes",
  children_dealbreaker: false,
  marriage_intent: "within_3_years",
  life_priorities: ["family", "work"],
  money_style: "balanced",
  weekend_style: "both",
  contact_frequency: "few_days",
  housework: "discuss",
  relationship_pace: "normal",
  tone: "polite",
  message_length: "medium",
  emoji: "sometimes",
  humor: "medium",
};

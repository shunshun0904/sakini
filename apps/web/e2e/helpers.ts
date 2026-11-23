import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { TERMS_VERSION, type ServicePhase } from "@sakini/shared";

const PHOTO_FIXTURE = fileURLToPath(new URL("./fixtures/sample-photo.jpg", import.meta.url));

/** ローカルの Mailpit（Supabase の local_smtp）の API */
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

type MailSummary = { ID: string; Subject: string; To: { Address: string }[]; Created: string };

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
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

/** メールアドレスでログインする（メールのリンクを開く） */
export async function loginWithEmail(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByRole("button", { name: "ログイン用のリンクを送る" }).click();
  await expect(page.getByText("メールを送りました")).toBeVisible();
  const mail = await waitForMail(email, "ログイン用のリンク");
  await page.goto(extractLoginLink(mail.html));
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

/** fieldset（legend）の中の選択肢を選ぶ */
export async function choose(page: Page, legend: RegExp, label: string): Promise<void> {
  await page.getByRole("group", { name: legend }).getByLabel(label, { exact: true }).check();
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

/** 利用中の会員にする（年齢確認・質問票・あなたのAIまで済んだ状態。女性には承認済みの写真も1枚付ける） */
export async function completeMember(
  id: string,
  name: string,
  gender: "female" | "male",
): Promise<void> {
  const admin = adminClient();
  const now = new Date().toISOString();
  const seeking = gender === "female" ? "male" : "female";
  if (gender === "female") {
    const path = `${id}/face.jpg`;
    const { error: uploadError } = await admin.storage
      .from("photos")
      .upload(path, readFileSync(PHOTO_FIXTURE), { contentType: "image/jpeg", upsert: true });
    if (uploadError) throw uploadError;
    const { error: photoError } = await admin
      .from("photos")
      .insert({ user_id: id, storage_path: path, review_status: "approved" });
    if (photoError) throw photoError;
  }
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

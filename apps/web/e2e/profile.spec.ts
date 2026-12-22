import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { AGENT_LIMIT_TEXT, QUESTIONNAIRE_INTRO, TERMS_VERSION } from "@sakini/shared";
import sharp from "sharp";
import {
  SAMPLE_ANSWERS,
  adminClient,
  completeMember,
  loginAsOperator,
  loginWithEmail,
  uniqueEmail,
} from "./helpers";

/** SCREENSHOTS_DIR を付けて実行したときだけ、画面を撮る */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/**
 * プロフィールの充実度：写真と入力を勧める（男女とも写真は任意）。
 * ホームで次にやることを1つ勧め、マイページですべての項目と入力し直す場所を見せる。
 */
test("プロフィールの充実度：ホームで次にやることを勧め、すべて済むと案内が消える", async ({
  page,
}) => {
  const email = uniqueEmail("e2e-profile");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "そうた", "male");

  // 1. ホーム：写真も任意の回答もないので0%。次は写真を勧め、なぜ効くのかを書く
  await loginWithEmail(page, email);
  await page.goto("/home");
  const nudge = page.getByRole("region", { name: "プロフィールの充実度" });
  await expect(nudge.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  await expect(nudge.getByText("写真を1枚以上", { exact: true })).toBeVisible();
  await expect(nudge.getByText(/写真とプロフィールを見て「いいね」を決めます/)).toBeVisible();
  await snap(page, "profile-01-home");

  // 2. マイページ：6つの項目と、入力し直す場所（質問票の編集のその設問）
  await page.goto("/mypage");
  const card = page.getByRole("region", { name: "プロフィールの充実度" });
  await expect(card.getByRole("listitem")).toHaveCount(6);
  await snap(page, "profile-02-mypage");
  await card.getByRole("link", { name: "趣味を3つ以上を入力する" }).click();
  await expect(page).toHaveURL(/\/onboarding\/profile\?step=interests$/);
  await expect(page.getByRole("heading", { name: "基本情報" })).toBeVisible();
  await expect(
    page.getByText(/3つ以上あると、お相手と共通の話題が見つかりやすくなります/),
  ).toBeVisible();

  // 3. 写真が承認され、任意の回答もそろうと100%になり、ホームの案内は出なくなる
  const admin = adminClient();
  for (const n of [1, 2, 3]) {
    const path = `${userId}/p${n}.jpg`;
    const { error: uploadError } = await admin.storage
      .from("photos")
      .upload(path, readFileSync("e2e/fixtures/sample-photo.jpg"), {
        contentType: "image/jpeg",
        upsert: true,
      });
    if (uploadError) throw uploadError;
    const { error: photoError } = await admin
      .from("photos")
      .insert({ user_id: userId, storage_path: path, review_status: "approved", sort_order: n });
    if (photoError) throw photoError;
  }
  const { error: answerError } = await admin.from("questionnaire_answers").upsert([
    {
      user_id: userId,
      question_id: "self_intro",
      answer: "都内で働いています。".repeat(12),
    },
    { user_id: userId, question_id: "interests", answer: ["travel", "movies", "music"] },
    { user_id: userId, question_id: "values_note", answer: "家族や友人との時間を大切にしています" },
    { user_id: userId, question_id: "favorite_topics", answer: ["travel", "food"] },
  ]);
  if (answerError) throw answerError;

  await page.goto("/mypage");
  await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  await expect(card.getByText(/プロフィールが充実しています/)).toBeVisible();
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "プロフィールの充実度" })).toHaveCount(0);
});

test("質問票の回答を直すと、編集を終えたときに、あなたのAIを作り直す（変わっていなければ作り直さない）", async ({
  page,
}) => {
  const email = uniqueEmail("e2e-refresh");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "あやと", "male");
  const admin = adminClient();
  const versions = async () => {
    const { count } = await admin
      .from("agent_personas")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    return count ?? 0;
  };
  expect(await versions()).toBe(1);

  // 質問票の回答を直す（あなたのAIより新しくなる）
  const { error: answerError } = await admin.from("questionnaire_answers").upsert(
    Object.entries({
      ...SAMPLE_ANSWERS,
      display_name: "あやと",
      gender: "male",
      seeking_gender: "female",
    }).map(([question_id, answer]) => ({ user_id: userId, question_id, answer })),
  );
  if (answerError) throw answerError;

  // 編集を終える（写真の画面の「保存して戻る」）と、あなたのAIを作り直す
  await loginWithEmail(page, email);
  await page.goto("/onboarding/profile?step=photos");
  await expect(page.getByText("直した内容は、あなたのAIにも反映します")).toBeVisible();
  // 編集は段ごとに保存し、開き直すと最初の段から始まるので、保存のことは書かない（設計判断 171）
  await expect(page.getByText(QUESTIONNAIRE_INTRO.editLead)).toBeVisible();
  await expect(page.getByText(QUESTIONNAIRE_INTRO.resume)).toHaveCount(0);
  await page.getByRole("button", { name: "保存して戻る" }).click();
  await expect(page).not.toHaveURL(/\/onboarding\/profile/);
  await expect.poll(versions).toBe(2);

  // 変わっていなければ、作り直さない
  const again = await page.request.post("/api/agent/refresh", { data: {} });
  expect(await again.json()).toEqual({ refreshed: false });
  expect(await versions()).toBe(2);
});

test("あなたのAIのすぐの作り直しは1日3回まで：超えたら保存だけして、夜の処理で反映すると伝える（設計判断 153）", async ({
  page,
}) => {
  const email = uniqueEmail("e2e-refresh-limit");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "みずき", "female");
  const admin = adminClient();
  const versions = async () => {
    const { count } = await admin
      .from("agent_personas")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);
    return count ?? 0;
  };
  expect(await versions()).toBe(1);

  // 今日の3回を使い切った状態にする（本人の回数と同じ「名前:利用者の ID」で数える）
  for (let i = 0; i < 3; i++) {
    const { data, error: limitError } = await admin.rpc("consume_rate_limit", {
      p_key: `agentGenerate:${userId}`,
      p_limit: 3,
      p_window_seconds: 24 * 60 * 60,
    });
    if (limitError) throw limitError;
    expect(data).toBe(true);
  }

  // 質問票の回答を直す（あなたのAIより新しくなる）
  const { error: answerError } = await admin.from("questionnaire_answers").upsert(
    Object.entries({
      ...SAMPLE_ANSWERS,
      display_name: "みずき",
      gender: "female",
      seeking_gender: "male",
    }).map(([question_id, answer]) => ({ user_id: userId, question_id, answer })),
  );
  if (answerError) throw answerError;

  // 編集を終えても、すぐには作り直さず、夜の処理で反映すると伝える
  await loginWithEmail(page, email);
  await page.goto("/onboarding/profile?step=photos");
  await expect(page.getByText(AGENT_LIMIT_TEXT.editNote)).toBeVisible();
  await page.getByRole("button", { name: "保存して戻る" }).click();
  await expect(page.getByText(AGENT_LIMIT_TEXT.deferred)).toBeVisible();
  expect(await versions()).toBe(1);
  await page.getByRole("button", { name: "わかりました" }).click();
  await expect(page).not.toHaveURL(/\/onboarding\/profile/);

  // 「同じ回答でAIを作り直す」も、上限の理由を伝えて止める
  const generate = await page.request.post("/api/agent/generate", { data: {} });
  expect(generate.status()).toBe(429);
  expect((await generate.json()).error.message).toBe(AGENT_LIMIT_TEXT.regenerateLimited);
  expect(await versions()).toBe(1);

  // 上限に当たった人として数える（有料で回数を足すかを決める材料。運営の画面に出す）
  const { data: denials, error: denialError } = await admin.rpc("admin_rate_limit_denials", {
    p_days: 30,
  });
  if (denialError) throw denialError;
  const rows = (denials ?? []) as { name: string; users: number }[];
  expect(rows.find((row) => row.name === "agentGenerate")?.users ?? 0).toBeGreaterThan(0);
});

test("初めてあなたのAIを作るときは、作れた分だけを1日3回に数える（失敗が続いても登録が止まらない。設計判断 153）", async ({
  page,
}) => {
  const email = uniqueEmail("e2e-first-agent");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  const admin = adminClient();

  // 質問票まで済み、あなたのAIはまだない（登録の手続きの途中）
  const now = new Date().toISOString();
  const { error: profileError } = await admin
    .from("profiles")
    .update({
      display_name: "はるき",
      gender: "male",
      seeking_gender: "female",
      birth_date: "1994-04-04",
      prefecture: "13",
      status: "onboarding",
      consented_at: now,
      terms_version: TERMS_VERSION,
      questionnaire_completed_at: now,
    })
    .eq("user_id", userId);
  if (profileError) throw profileError;
  const { error: answerError } = await admin.from("questionnaire_answers").upsert(
    Object.entries({
      ...SAMPLE_ANSWERS,
      display_name: "はるき",
      gender: "male",
      seeking_gender: "female",
    }).map(([question_id, answer]) => ({ user_id: userId, question_id, answer })),
  );
  if (answerError) throw answerError;

  // 初めて作るのに3回失敗した（Claude が止まっていたなど）ことにする：試す回数だけが増え、1日3回の分は減らない
  for (let i = 0; i < 3; i++) {
    const { error: limitError } = await admin.rpc("consume_rate_limit", {
      p_key: `agentCreate:${userId}`,
      p_limit: 10,
      p_window_seconds: 60 * 60,
    });
    if (limitError) throw limitError;
  }

  await loginWithEmail(page, email);
  const generate = () => page.request.post("/api/agent/generate", { data: {} });
  // 初めて作れた1回と、作り直し2回で、1日3回
  expect((await generate()).status()).toBe(200);
  expect((await generate()).status()).toBe(200);
  expect((await generate()).status()).toBe(200);
  const over = await generate();
  expect(over.status()).toBe(429);
  expect((await over.json()).error.message).toBe(AGENT_LIMIT_TEXT.regenerateLimited);
  const { count } = await admin
    .from("agent_personas")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  expect(count).toBe(3);
});

test("運営が写真を承認すると、お相手に見せる前に位置情報（EXIF）が消える", async ({ page }) => {
  const email = uniqueEmail("e2e-exif");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const userId = created.user.id;
  await completeMember(userId, "けんた", "male");

  // 撮影場所（GPS）と向き（横倒し）の情報が入った写真を、審査待ちで登録する
  const withLocation = await sharp({
    create: { width: 40, height: 20, channels: 3, background: "#5070e0" },
  })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "35/1 41/1 0/1" } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  expect((await sharp(withLocation).metadata()).exif).toBeDefined();
  const admin = adminClient();
  const path = `${userId}/with-location.jpg`;
  const { error: uploadError } = await admin.storage
    .from("photos")
    .upload(path, withLocation, { contentType: "image/jpeg", upsert: true });
  if (uploadError) throw uploadError;
  const { error: photoError } = await admin
    .from("photos")
    .insert({ user_id: userId, storage_path: path, review_status: "pending" });
  if (photoError) throw photoError;

  // 運営者が管理画面で承認する
  await loginAsOperator(page);
  await page.goto("/admin/photos");
  const card = page.locator("section", { hasText: userId });
  await card.getByRole("button", { name: "承認" }).click();
  await expect(page.locator("section", { hasText: userId })).toHaveCount(0);

  // 保存されている写真から、位置情報などのメタデータが消え、向きは画素に反映されている
  const { data: stored, error: downloadError } = await admin.storage.from("photos").download(path);
  if (downloadError) throw downloadError;
  const meta = await sharp(Buffer.from(await stored.arrayBuffer())).metadata();
  expect(meta.exif).toBeUndefined();
  expect(meta.orientation).toBeUndefined();
  expect([meta.width, meta.height]).toEqual([20, 40]);
  const { data: row } = await admin
    .from("photos")
    .select("id, review_status")
    .eq("storage_path", path)
    .single();
  expect(row?.review_status).toBe("approved");
  // 丸い顔写真に使う、小さな写しもできている（設計判断 240）
  const { data: thumbnail } = await admin
    .from("photo_thumbnails")
    .select("data_url")
    .eq("photo_id", row?.id)
    .single();
  expect(thumbnail?.data_url).toMatch(/^data:image\/jpeg;base64,/);
});

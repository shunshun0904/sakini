import { COUNTERPART_PROFILE_TEXT, OWN_PHOTO_TEXT } from "@sakini/shared";
import { expect, test } from "@playwright/test";
import {
  addPhoto,
  adminClient,
  completeMember,
  findUserId,
  loginWithEmail,
  uniqueEmail,
} from "./helpers";

/** お相手のプロフィール（大切にしていること・結婚についての考え・写真の拡大）と、自分の写真の1枚目（設計判断 243） */
const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  const admin = adminClient();
  await admin.from("proposals").delete().in("user_id", ids);
  await admin.from("agent_sessions").delete().in("user_a", ids);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await admin
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

async function createUser(label: string): Promise<string> {
  const { data, error } = await adminClient().auth.admin.createUser({
    email: uniqueEmail(label),
    email_confirm: true,
  });
  if (error) throw error;
  createdIds.push(data.user.id);
  return data.user.id;
}

/** AIマッチングした2人にし、me の側の提案の ID を返す */
async function propose(me: string, him: string): Promise<string> {
  const admin = adminClient();
  const { data: session, error: sessionError } = await admin
    .from("agent_sessions")
    .insert({
      user_a: him,
      user_b: me,
      engine_name: "mock",
      engine_version: "0.1.0",
      status: "done",
      run_date: new Date().toISOString().slice(0, 10),
    })
    .select("id")
    .single();
  if (sessionError) throw sessionError;
  const { data: proposal, error } = await admin
    .from("proposals")
    .insert({
      session_id: session.id,
      user_id: me,
      counterpart_id: him,
      status: "pending",
      expires_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (error) throw error;
  return proposal.id;
}

test("お相手の考えを読み、写真を大きく見る。写真がない人には、そのことを書く", async ({ page }) => {
  const admin = adminClient();
  const email = uniqueEmail("profile-view");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "りん", "female");

  const withPhotos = await createUser("profile-view-a");
  await completeMember(withPhotos, "そう", "male");
  await addPhoto(withPhotos, "approved", "one");
  await addPhoto(withPhotos, "approved", "two");
  const { error } = await admin
    .from("agent_personas")
    .update({
      style: {
        tone: "polite",
        interests: ["travel"],
        values: { life_priorities: ["family", "work"], marriage_intent: "undecided" },
      },
    })
    .eq("user_id", withPhotos)
    .eq("is_active", true);
  if (error) throw error;
  const withoutPhotos = await createUser("profile-view-b");
  await completeMember(withoutPhotos, "かい", "male");

  await page.goto(`/proposals/${await propose(me, withPhotos)}`);
  await expect(page.getByText(COUNTERPART_PROFILE_TEXT.priorities)).toBeVisible();
  await expect(page.getByText("家族・仕事")).toBeVisible();
  await expect(page.getByText("まだわからない")).toBeVisible();

  // 押すと大きく見られ、ボタンと矢印のキーで替えられる。閉じると、押した写真に戻る
  const first = page.getByRole("button", { name: COUNTERPART_PROFILE_TEXT.openPhoto("そう", 1) });
  await first.click();
  const viewer = page.getByRole("dialog", { name: "そうさんの写真" });
  await expect(viewer.getByText("1 / 2")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "前の写真" })).toBeDisabled();
  await viewer.getByRole("button", { name: "次の写真" }).click();
  await expect(viewer.getByText("2 / 2")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByText("1 / 2")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(first).toBeFocused();

  // 2枚目から開くと、2枚目が出る
  await page.getByRole("button", { name: COUNTERPART_PROFILE_TEXT.openPhoto("そう", 2) }).click();
  await expect(viewer.getByText("2 / 2")).toBeVisible();
  await viewer.getByRole("button", { name: "閉じる" }).click();
  await expect(viewer).toHaveCount(0);

  await page.goto(`/proposals/${await propose(me, withoutPhotos)}`);
  await expect(page.getByRole("heading", { level: 1, name: /かい/ })).toBeVisible();
  await expect(page.getByText(COUNTERPART_PROFILE_TEXT.noPhoto)).toBeVisible();
  // 答えのない項目は、見出しごと出さない
  await expect(page.getByText(COUNTERPART_PROFILE_TEXT.marriage)).toHaveCount(0);
});

test("自分の写真の1枚目を選べ、消す前に確かめる", async ({ page }) => {
  const admin = adminClient();
  const email = uniqueEmail("own-photos");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "みお", "female");
  const second = await addPhoto(me, "approved", "second");
  const order = async () => {
    const { data, error } = await admin
      .from("photos")
      .select("id, sort_order")
      .eq("user_id", me)
      .order("sort_order");
    if (error) throw error;
    return data;
  };

  await page.goto("/onboarding/profile?step=photos");
  await page.getByRole("button", { name: OWN_PHOTO_TEXT.makeFirstLabel(2) }).click();
  await expect.poll(async () => (await order())[0]?.id).toBe(second);
  expect((await order()).map((p) => p.sort_order)).toEqual([0, 1]);

  // 「やめる」で残り、「削除する」で消える
  await page.getByRole("button", { name: OWN_PHOTO_TEXT.removeLabel(2) }).click();
  await expect(page.getByText(OWN_PHOTO_TEXT.confirm(2))).toBeVisible();
  await expect(page.getByRole("button", { name: OWN_PHOTO_TEXT.cancel })).toBeFocused();
  await page.getByRole("button", { name: OWN_PHOTO_TEXT.cancel }).click();
  await expect(page.getByText(OWN_PHOTO_TEXT.confirm(2))).toHaveCount(0);
  expect(await order()).toHaveLength(2);
  await page.getByRole("button", { name: OWN_PHOTO_TEXT.removeLabel(2) }).click();
  await page.getByRole("button", { name: OWN_PHOTO_TEXT.submit }).click();
  await expect(page.getByText("写真 1枚")).toBeVisible();
  expect((await order()).map((p) => p.id)).toEqual([second]);
});

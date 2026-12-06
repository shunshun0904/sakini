import { expect, test } from "@playwright/test";
import { ACQUAINTANCE_KIND_LABELS, ACQUAINTANCE_MAX, ACQUAINTANCE_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 知り合いを避ける（設計判断 207）の API と設定の画面：登録（名前は符号にして残し、種類と登録した日だけを返す）、
 * 同じ名前（「株式会社」の有無・全角と半角の違いを含む）を登録した2人が毎晩の組み合わせから外れる
 * （list_excluded_pairs）、同じ名前の2回目・6つ目・「会社」だけなどをはじく、消す（自分の分だけ）
 */

/** このテストで作った利用者。後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、終わったら一時停止にする */
const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  await adminClient()
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

/** 毎晩の組み合わせから外す2人（小さい id が先） */
async function excludedPairs(): Promise<string[]> {
  const { data, error } = await adminClient().rpc("list_excluded_pairs");
  if (error) throw error;
  return ((data ?? []) as { user_x: string; user_y: string }[]).map(
    (row) => `${row.user_x}:${row.user_y}`,
  );
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

test("知り合いを避ける：設定から名前を登録すると、同じ名前の人と組み合わせから外れ、消すと戻る（設計判断 207）", async ({
  browser,
  page,
  request,
}) => {
  // ログインしていなければ使えない
  expect((await request.get("/api/acquaintances")).status()).toBe(401);
  expect(
    (
      await request.post("/api/acquaintances", { data: { kind: "workplace", name: "サキニ" } })
    ).status(),
  ).toBe(401);

  // 毎回ちがう名前にして、前に流したテストの登録と重ならないようにする
  const company = `サキニ商事${Date.now().toString(36)}`;

  const email = uniqueEmail("acquaintance");
  await loginWithEmail(page, email);
  const me = await findUserId(email);
  createdIds.push(me);
  await completeMember(me, "けんと", "male");

  // 設定の画面から開く
  await page.goto("/settings");
  await page.getByRole("link", { name: new RegExp(ACQUAINTANCE_TEXT.settingsLink) }).click();
  await expect(page).toHaveURL(/\/settings\/acquaintances$/);
  await expect(
    page.getByRole("heading", { name: ACQUAINTANCE_TEXT.title, level: 1 }),
  ).toBeVisible();
  const list = page.getByRole("region", { name: ACQUAINTANCE_TEXT.listTitle });
  const nameInput = page.getByRole("textbox", { name: ACQUAINTANCE_TEXT.nameLabel, exact: true });
  await expect(list.getByText(ACQUAINTANCE_TEXT.empty)).toBeVisible();

  // 「会社」だけの名前ははじく（送る前に画面で止める）
  await nameInput.fill("会社");
  await page.getByRole("button", { name: ACQUAINTANCE_TEXT.add }).click();
  await expect(page.getByText(ACQUAINTANCE_TEXT.errors.generic)).toBeVisible();

  // 会社・団体として登録する。一覧には種類と登録した日だけが出て、名前は出ない
  await nameInput.fill(`株式会社${company}`);
  await page.getByRole("button", { name: ACQUAINTANCE_TEXT.add }).click();
  await expect(page.getByText(ACQUAINTANCE_TEXT.added)).toBeVisible();
  await expect(list.getByText(ACQUAINTANCE_KIND_LABELS.workplace)).toBeVisible();
  await expect(list.getByText(company)).toHaveCount(0);
  await expect(page.getByText(ACQUAINTANCE_TEXT.remaining(ACQUAINTANCE_MAX - 1))).toBeVisible();

  const mine = await (await page.request.get("/api/acquaintances")).json();
  expect(mine).toEqual({
    items: [{ id: expect.any(String), kind: "workplace", createdAt: expect.any(String) }],
    max: ACQUAINTANCE_MAX,
  });
  const myEntryId: string = mine.items[0].id;

  // 「株式会社」の有無や半角の違いは同じ名前として扱い、2回目は登録できない
  const duplicate = await page.request.post("/api/acquaintances", {
    data: { kind: "school", name: `${company}（株）` },
  });
  expect(duplicate.status()).toBe(409);
  expect((await duplicate.json()).error.message).toBe(ACQUAINTANCE_TEXT.errors.duplicate);

  // 入力の確かめ：種類がない・短すぎる・「大学」だけ
  for (const data of [
    { kind: "hobby", name: company },
    { kind: "workplace", name: "株式会社" },
    { kind: "school", name: "大学" },
  ]) {
    const invalid = await page.request.post("/api/acquaintances", { data });
    expect(invalid.status()).toBe(400);
  }

  // もう1人が、表記の違う同じ名前を登録する。応答には、同じ名前の人がいるかどうかは出ない
  const otherEmail = uniqueEmail("acquaintance-other");
  const otherContext = await browser.newContext();
  try {
    const otherPage = await otherContext.newPage();
    await loginWithEmail(otherPage, otherEmail);
    const other = await findUserId(otherEmail);
    createdIds.push(other);
    await completeMember(other, "ひな", "female");

    const added = await otherPage.request.post("/api/acquaintances", {
      data: { kind: "workplace", name: `${company} Co., Ltd.` },
    });
    expect(added.status()).toBe(201);
    const body = await added.json();
    expect(Object.keys(body)).toEqual(["item"]);
    expect(Object.keys(body.item).sort()).toEqual(["createdAt", "id", "kind"]);

    // 2人は毎晩の組み合わせ（AIマッチング・さがす・選ぶ）から外れる
    expect(await excludedPairs()).toContain(pairKey(me, other));

    // ほかの人の登録は消せない（見つからない扱い）。正しくない id も同じ
    expect((await page.request.delete(`/api/acquaintances/${body.item.id}`)).status()).toBe(404);
    expect((await page.request.delete("/api/acquaintances/not-a-uuid")).status()).toBe(404);

    // 登録は5つまで（あと4つ登録すると、6つ目ははじく）
    for (const [kind, name] of [
      ["school", `${company}大学`],
      ["school", `${company}高等学校`],
      ["workplace", `${company}病院`],
      ["workplace", `${company}銀行`],
    ]) {
      const ok = await page.request.post("/api/acquaintances", { data: { kind, name } });
      expect(ok.status()).toBe(201);
    }
    const over = await page.request.post("/api/acquaintances", {
      data: { kind: "workplace", name: `${company}物産` },
    });
    expect(over.status()).toBe(409);
    expect((await over.json()).error.message).toBe(ACQUAINTANCE_TEXT.errors.limit);

    // 読み直すと、登録の欄の代わりに「5つ登録しています」が出る
    await page.reload();
    await expect(page.getByText(ACQUAINTANCE_TEXT.full)).toBeVisible();
    await expect(page.getByRole("button", { name: ACQUAINTANCE_TEXT.add })).toHaveCount(0);
    await expect(list.getByRole("listitem")).toHaveCount(ACQUAINTANCE_MAX);

    // 最初の登録を、確かめてから消す。消すと2人は組み合わせから外れなくなる
    await list.getByRole("button", { name: ACQUAINTANCE_TEXT.remove }).first().click();
    await expect(list.getByText(ACQUAINTANCE_TEXT.removeConfirm)).toBeVisible();
    await list.getByRole("button", { name: ACQUAINTANCE_TEXT.remove }).first().click();
    await expect(page.getByText(ACQUAINTANCE_TEXT.removed)).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(ACQUAINTANCE_MAX - 1);
    await expect(page.getByRole("button", { name: ACQUAINTANCE_TEXT.add })).toBeVisible();

    const after = await (await page.request.get("/api/acquaintances")).json();
    expect(after.items.map((item: { id: string }) => item.id)).not.toContain(myEntryId);
    expect(await excludedPairs()).not.toContain(pairKey(me, other));
  } finally {
    await otherContext.close();
  }
});

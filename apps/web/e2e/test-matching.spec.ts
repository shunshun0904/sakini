import { expect, test } from "@playwright/test";
import { adminClient, completeMember, loginAsOperator, uniqueEmail } from "./helpers";

/**
 * 事前登録の間の挙動テスト（設計判断 141）：運営が入り切りし、テスト用アカウントをメールアドレスで指定して外せる。
 * 毎晩の処理が、架空の利用者とテスト用アカウントのあいだだけで動くことは、ワーカーのテスト（test_batch.py）と
 * DB のテスト（supabase/tests/database/test_matching.test.sql）で確かめている。
 */

test.afterAll(async () => {
  // 失敗しても、ほかのテストに挙動テストのオンが残らないようにする
  await adminClient().from("service_settings").update({ value: false }).eq("key", "test_matching");
});

test("運営は挙動テストを入り切りし、テスト用アカウントを指定して外せる", async ({ page }) => {
  const email = uniqueEmail("e2e-tester");
  const { data: created, error } = await adminClient().auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const testerId = created.user.id;
  await completeMember(testerId, "てすとさん", "male");

  await loginAsOperator(page);
  await page.goto("/admin/test-matching");
  await expect(page.getByRole("heading", { level: 1, name: "挙動テスト" })).toBeVisible();
  // E2E は正式公開で流すので、オンでも動かないことを伝える
  await expect(page.getByText(/オンでも動きません/)).toBeVisible();

  // 始める前に、もう一度確かめる
  await page.getByRole("button", { name: "挙動テストを始める" }).click();
  await expect(page.getByText(/Claude\s*の費用がかかります/)).toBeVisible();
  await page.getByRole("button", { name: "始める", exact: true }).click();
  await expect(page.getByRole("button", { name: "挙動テストを止める" })).toBeVisible();
  const { data: on } = await adminClient()
    .from("service_settings")
    .select("value")
    .eq("key", "test_matching")
    .single();
  expect(on?.value).toBe(true);

  // 登録していないメールアドレスは指定できない
  const input = page.getByLabel("テスト用アカウントのメールアドレス");
  await input.fill(`nobody-${email}`);
  await page.getByRole("button", { name: "テスト用アカウントにする" }).click();
  await expect(page.getByText(/このメールアドレスの利用者は見つかりません/)).toBeVisible();

  await input.fill(email.toUpperCase());
  await page.getByRole("button", { name: "テスト用アカウントにする" }).click();
  const removeButton = page.getByRole("button", { name: "てすとさんをテスト用アカウントから外す" });
  await expect(removeButton).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  const { data: marked } = await adminClient()
    .from("review_accounts")
    .select("role")
    .eq("user_id", testerId)
    .single();
  expect(marked?.role).toBe("tester");

  // 外すと、テスト用アカウントの印だけが消える
  await removeButton.click();
  await expect(removeButton).toHaveCount(0);
  const { data: removed } = await adminClient()
    .from("review_accounts")
    .select("role")
    .eq("user_id", testerId);
  expect(removed).toEqual([]);

  await page.getByRole("button", { name: "挙動テストを止める" }).click();
  await expect(page.getByRole("button", { name: "挙動テストを始める" })).toBeVisible();

  // 操作の記録に残る（中身のメールアドレスは残さない）
  const { data: log } = await adminClient()
    .from("operator_audit_log")
    .select("action, detail")
    .in("action", ["change_test_matching", "change_test_account"])
    .order("created_at", { ascending: false })
    .limit(4);
  expect((log ?? []).map((row) => row.action)).toEqual([
    "change_test_matching",
    "change_test_account",
    "change_test_account",
    "change_test_matching",
  ]);
  expect(JSON.stringify(log)).not.toContain(email);
});

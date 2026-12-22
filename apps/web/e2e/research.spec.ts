import { expect, test } from "@playwright/test";
import { PATHS, RESEARCH_POLICY_ANCHOR, RESEARCH_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/**
 * 研究・分析への協力（設計判断 147。Notion SAKINI-108）：既定はオンで、設定でオフにできる。オフにすると DB に残り、
 * 切り替えた日時が入る。設定から、ヘルプを通ってプライバシーポリシーの「13. 研究・分析への利用」へ移れる
 */

const createdIds: string[] = [];

test.afterEach(async () => {
  if (createdIds.length === 0) return;
  const ids = createdIds.splice(0);
  // 後の日次バッチ（matching.spec.ts）の候補に混ざらないよう、一時停止にする
  await adminClient()
    .from("profiles")
    .update({ status: "paused" })
    .in("user_id", ids)
    .eq("status", "active");
});

test("設定で研究・分析への協力をオフにでき、読み直してもオフのまま。プライバシーポリシーの 13. へ移れる", async ({
  page,
}) => {
  const email = uniqueEmail("research");
  await loginWithEmail(page, email);
  const id = await findUserId(email);
  createdIds.push(id);
  await completeMember(id, "みのり", "female");

  await page.goto(PATHS.settings);
  await expect(page.getByRole("heading", { name: RESEARCH_TEXT.sectionTitle })).toBeVisible();
  const toggle = () => page.getByRole("switch", { name: new RegExp(RESEARCH_TEXT.settingLabel) });
  await expect(toggle()).toBeChecked();
  // 保存が終わってから読み直す（押した直後は表示だけが先に変わる）
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/settings") &&
        response.request().method() === "PATCH" &&
        response.ok(),
    ),
    toggle().uncheck(),
  ]);
  await page.reload();
  await expect(toggle()).not.toBeChecked();

  const { data, error } = await adminClient()
    .from("profiles")
    .select("research_participation, research_participation_changed_at")
    .eq("user_id", id)
    .single();
  if (error) throw error;
  expect(data.research_participation).toBe(false);
  expect(data.research_participation_changed_at).not.toBeNull();

  // 「くわしく」からヘルプの答えへ、そこからポリシーの節へ（設計判断 256）
  await page.getByRole("link", { name: `${RESEARCH_TEXT.settingLabel}について、くわしく` }).click();
  await expect(page).toHaveURL(/\/help\?q=research#research$/);
  await page.getByRole("link", { name: "プライバシーポリシー「13. 研究・分析への利用」" }).click();
  await expect(page).toHaveURL(new RegExp(`${PATHS.privacy}#${RESEARCH_POLICY_ANCHOR}$`));
  await expect(page.getByRole("heading", { name: "13. 研究・分析への利用" })).toBeVisible();
  await expect(page.getByText(/使わない情報：利用者どうしのメッセージ/)).toBeVisible();
});

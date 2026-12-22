import { expect, test } from "@playwright/test";
import { CHAT_PAGE_SIZE, CHAT_TEXT } from "@sakini/shared";
import {
  adminClient,
  completeMember,
  findUserId,
  loginWithEmail,
  runSql,
  uniqueEmail,
} from "./helpers";

/** 本マッチング後のやり取りの手触り（設計判断 253）：すぐ出る送信・送り直し・前のメッセージ・話題の案 */
const members: string[] = [];

test.afterEach(async () => {
  const ids = members.splice(0);
  if (ids.length > 0) {
    await adminClient().from("profiles").update({ status: "paused" }).in("user_id", ids);
  }
});

const HOUR = 3_600_000;
const TOTAL = CHAT_PAGE_SIZE + 20;

/** 本マッチングした2人と、2日前に止まった TOTAL 通のやり取りを用意する */
async function prepareChat() {
  const admin = adminClient();
  const email = uniqueEmail("chat-a");
  const ids: string[] = [];
  for (const [address, name, gender] of [
    [email, "ひなた", "female"],
    [uniqueEmail("chat-b"), "れん", "male"],
  ] as const) {
    const { error } = await admin.auth.admin.createUser({ email: address, email_confirm: true });
    if (error) throw error;
    const id = await findUserId(address);
    members.push(id);
    ids.push(id);
    await completeMember(id, name, gender);
  }
  const [a, b] = ids as [string, string];
  const { data: session, error: sessionError } = await admin
    .from("agent_sessions")
    .insert({ user_a: a, user_b: b, engine_name: "mock", engine_version: "test", status: "done" })
    .select("id")
    .single();
  if (sessionError) throw sessionError;
  const { data: match, error: matchError } = await admin
    .from("matches")
    .insert({ user_a: a, user_b: b, session_id: session.id })
    .select("id")
    .single();
  if (matchError) throw matchError;
  // 注意の印が付かない、番号つきの短い文。送信の回数の制限（1分に30通）に当たらないよう、分けて書き、記録を消す
  for (let from = 0; from < TOTAL; from += 40) {
    const { error } = await admin.from("messages").insert(
      Array.from({ length: Math.min(40, TOTAL - from) }, (_, n) => from + n).map((i) => ({
        match_id: match.id,
        sender_id: i % 2 === 0 ? a : b,
        body: `${i + 1}通目です`,
        created_at: new Date(Date.now() - 48 * HOUR - (TOTAL - i) * 60_000).toISOString(),
      })),
    );
    if (error) throw error;
    runSql(`delete from private.rate_limit_events where key in ('messages:${a}', 'messages:${b}')`);
  }
  return { admin, email, a, b, matchId: match.id };
}

test("送った文はすぐ出て、返事が途切れても送り直せて、二重に届かない", async ({ page }) => {
  const { admin, email, a, matchId } = await prepareChat();
  await loginWithEmail(page, email);
  await page.goto(`/messages/${matchId}`);
  const history = page.getByRole("list", { name: "これまでのメッセージ" });
  const input = page.getByLabel("メッセージを入力");

  // 話題の案（2日止まっている）。押すと、書きかけの文の下に入る
  await expect(page.getByText(/返事に迷ったら/)).toBeVisible();
  await input.fill("お返事が遅くなりました");
  await page.getByRole("listitem").getByRole("button").first().click();
  await expect(input).toHaveValue(/^お返事が遅くなりました\n.+/);

  // サーバーの返事を止めている間も、吹き出しは出て、入力欄は空く
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/rest/v1/messages?*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    await route.continue();
  });
  await input.fill("こんばんは");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(history.getByText("こんばんは")).toBeVisible();
  await expect(history.getByText(CHAT_TEXT.sending)).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  release();
  await expect(history.getByText(CHAT_TEXT.sending)).toHaveCount(0);
  await expect(page.getByText(/返事に迷ったら/)).toHaveCount(0);

  // 届いたのに返事だけが途切れた：送れなかったと出る。送り直しても1通のまま
  await page.unroute("**/rest/v1/messages?*");
  let lost = 0;
  await page.route("**/rest/v1/messages?*", async (route) => {
    if (route.request().method() !== "POST" || lost > 0) return route.fallback();
    lost += 1;
    await route.fetch();
    await route.abort();
  });
  await input.fill("また明日");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(history.getByRole("alert")).toContainText("送信できませんでした");
  await page.getByRole("button", { name: CHAT_TEXT.retry }).click();
  await expect(history.getByRole("alert")).toHaveCount(0);
  await expect(history.getByText("また明日")).toHaveCount(1);
  const { count } = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("match_id", matchId)
    .eq("sender_id", a)
    .eq("body", "また明日");
  expect(count).toBe(1);
});

test("前のメッセージを足しても読んでいた所が動かず、その間に届いた分は知らせだけ出す", async ({
  page,
}) => {
  const { admin, email, b, matchId } = await prepareChat();
  await loginWithEmail(page, email);
  await page.goto(`/messages/${matchId}`);
  const history = page.getByRole("list", { name: "これまでのメッセージ" });
  await expect(history.getByRole("listitem")).toHaveCount(CHAT_PAGE_SIZE);
  await expect(history.getByText(`：${TOTAL}通目です`)).toBeInViewport();

  const older = page.getByRole("button", { name: CHAT_TEXT.older });
  await older.scrollIntoViewIfNeeded();
  const anchor = history.getByText(`：${TOTAL - CHAT_PAGE_SIZE + 3}通目です`);
  const before = (await anchor.boundingBox())!.y;
  await older.click();
  await expect(history.getByRole("listitem")).toHaveCount(TOTAL);
  expect(Math.abs((await anchor.boundingBox())!.y - before)).toBeLessThan(3);
  // 全部読んだら、ボタンは消える
  await expect(older).toHaveCount(0);

  // 送れなかった文が残っていても、次の知らせは出る。送ると、前のほうを読んでいても一番下へ動く
  await page.route("**/rest/v1/messages?*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await page.getByLabel("メッセージを入力").fill("送れない文");
  await page.getByRole("button", { name: "送信" }).click();
  const discard = page.getByRole("button", { name: CHAT_TEXT.discard });
  await expect(discard).toBeInViewport();
  // 下に固定した入力欄に隠れない
  const composer = await page
    .locator("form", { has: page.getByLabel("メッセージを入力") })
    .boundingBox();
  await expect
    .poll(async () => {
      const box = await discard.boundingBox();
      return box!.y + box!.height <= composer!.y;
    })
    .toBe(true);
  await history.getByText("：1通目です").scrollIntoViewIfNeeded();

  // 前のほうを読んでいる間に届いたら、画面は動かさずに知らせる。押すと一番下へ
  const { error } = await admin
    .from("messages")
    .insert({ match_id: matchId, sender_id: b, body: "いま届きました" });
  if (error) throw error;
  const newer = page.getByRole("button", { name: CHAT_TEXT.newer });
  await expect(newer).toBeVisible();
  await expect(history.getByText("いま届きました")).not.toBeInViewport();
  await newer.click();
  await expect(history.getByText("いま届きました")).toBeInViewport();
  await expect(newer).toHaveCount(0);
});

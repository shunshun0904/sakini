import { devices, expect, test, type Page } from "@playwright/test";
import { PATHS, WEB_PUSH_TEXT } from "@sakini/shared";
import { adminClient, completeMember, findUserId, loginWithEmail, uniqueEmail } from "./helpers";

/** iPhone への通知（設計判断 252）。Apple へはつながず、購読の仕組みだけを偽物にする */
const iPhone = devices["iPhone 15"];
test.use({ userAgent: iPhone.userAgent, viewport: iPhone.viewport });

const created: string[] = [];

test.afterEach(async () => {
  if (created.length === 0) return;
  const admin = adminClient();
  await admin.from("push_tokens").delete().in("user_id", created);
  await admin.from("profiles").update({ status: "paused" }).in("user_id", created);
  created.length = 0;
});

async function member(page: Page): Promise<string> {
  const email = uniqueEmail("web-push");
  await loginWithEmail(page, email);
  const id = await findUserId(email);
  created.push(id);
  await completeMember(id, "ひかり", "female");
  return id;
}

async function tokens(userId: string) {
  const { data, error } = await adminClient()
    .from("push_tokens")
    .select("token, platform")
    .eq("user_id", userId);
  if (error) throw error;
  return data;
}

/** ホーム画面から開いた iPhone のように見せ、購読は偽物の宛先を返す（購読の有無は端末に残る） */
async function openFromHomeScreen(page: Page) {
  await page.addInitScript(() => {
    // CI の軽いブラウザ（headless shell）では grantPermissions が通知に効かないので、許可も偽物にする
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    Notification.requestPermission = async () => "granted";
    Object.defineProperty(navigator, "standalone", { get: () => true });
    const bytes = (length: number) => new Uint8Array(length).fill(1).buffer;
    const read = (): string | null => localStorage.getItem("e2e.subscription");
    const toBytes = (value: string) =>
      Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0))
        .buffer;
    const subscription = (key: string) => ({
      endpoint: "https://web.push.apple.com/e2e",
      options: { applicationServerKey: toBytes(key) },
      getKey: (name: string) => {
        if (name === "auth") return bytes(16);
        const point = new Uint8Array(bytes(65));
        point[0] = 4;
        return point.buffer;
      },
      unsubscribe: async () => {
        localStorage.removeItem("e2e.subscription");
        return true;
      },
    });
    PushManager.prototype.getSubscription = async () => {
      const key = read();
      return (key ? subscription(key) : null) as PushSubscription | null;
    };
    PushManager.prototype.subscribe = async (options) => {
      const key = String(options?.applicationServerKey);
      localStorage.setItem("e2e.subscription", key);
      return subscription(key) as unknown as PushSubscription;
    };
  });
}

test("ホーム画面に追加していない iPhone には追加の手順を出し、ホームでは閉じられる", async ({
  page,
}) => {
  await member(page);
  await page.goto(PATHS.settings);
  await expect(page.getByText(WEB_PUSH_TEXT.installLead)).toBeVisible();
  await expect(page.getByText(WEB_PUSH_TEXT.installSteps[1])).toBeVisible();
  await expect(page.getByRole("button", { name: WEB_PUSH_TEXT.enable })).toHaveCount(0);

  await page.goto(PATHS.home);
  await expect(page.getByText(WEB_PUSH_TEXT.installLead)).toBeVisible();
  await page.getByRole("button", { name: WEB_PUSH_TEXT.later }).click();
  await expect(page.getByText(WEB_PUSH_TEXT.installLead)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(WEB_PUSH_TEXT.installLead)).toHaveCount(0);
});

test("通知を受け取り、止められ、ログアウトするとこの端末の宛先が消える", async ({ page }) => {
  await openFromHomeScreen(page);
  const me = await member(page);
  await adminClient().from("profiles").update({ push_notifications: false }).eq("user_id", me);

  await page.goto(PATHS.settings);
  await page.getByRole("button", { name: WEB_PUSH_TEXT.enable }).click();
  await expect(page.getByText(WEB_PUSH_TEXT.enabled)).toBeVisible();
  const [saved] = await tokens(me);
  expect(saved?.platform).toBe("web");
  expect(saved?.token).toMatch(/^webpush:.+:https:\/\/web\.push\.apple\.com\/e2e$/);
  const { data: profile } = await adminClient()
    .from("profiles")
    .select("push_notifications")
    .eq("user_id", me)
    .single();
  expect(profile?.push_notifications).toBe(true);

  await page.getByRole("button", { name: WEB_PUSH_TEXT.disable }).click();
  await expect(page.getByRole("button", { name: WEB_PUSH_TEXT.enable })).toBeVisible();
  expect(await tokens(me)).toEqual([]);

  await page.getByRole("button", { name: WEB_PUSH_TEXT.enable }).click();
  await expect(page.getByText(WEB_PUSH_TEXT.enabled)).toBeVisible();
  expect(await tokens(me)).toHaveLength(1);
  // 開き直しても「届けます」のまま
  await page.reload();
  await expect(page.getByText(WEB_PUSH_TEXT.enabled)).toBeVisible();

  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await tokens(me)).toEqual([]);
});

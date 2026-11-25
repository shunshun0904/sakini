import { expect, test, type Page } from "@playwright/test";
import { loginWithEmail, uniqueEmail } from "./helpers";

/**
 * Content-Security-Policy（設計判断 67）。画面ごとに新しい nonce を付けた CSP を返し、
 * Next.js のスクリプトは同じ nonce で動く。止められたものがあれば、ブラウザの違反の知らせを数える。
 */

async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __cspViolations: string[] };
    w.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      w.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations);
}

function nonceOf(csp: string): string | undefined {
  return /'nonce-([^']+)'/.exec(csp)?.[1];
}

test.describe("Content-Security-Policy", () => {
  test("画面ごとに新しい nonce の CSP を返し、スクリプトはその nonce で動く", async ({ page }) => {
    const violations = await watchViolations(page);

    const first = await page.goto("/");
    const csp = first?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    // そのほかの守りの見出し（設計判断 87。HSTS は https で開いたときだけブラウザが使う）
    const headers = first?.headers() ?? {};
    expect(headers["strict-transport-security"]).toBe("max-age=31536000");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    const nonce = nonceOf(csp);
    expect(nonce).toBeTruthy();

    // Next.js のスクリプトには、CSP と同じ nonce が付いている（DOM の属性からは見えないので nonce プロパティで見る）
    const scriptNonces = await page.evaluate(() =>
      [...document.querySelectorAll("script")].map((s) => s.nonce),
    );
    expect(scriptNonces.length).toBeGreaterThan(0);
    expect(scriptNonces.every((n) => n === nonce)).toBe(true);

    const second = await page.goto("/");
    expect(nonceOf(second?.headers()["content-security-policy"] ?? "")).not.toBe(nonce);
    expect(await violations()).toEqual([]);
  });

  test("ログインして手続きの画面を開いても、止められるものがない", async ({ page }) => {
    const violations = await watchViolations(page);
    await page.goto("/pricing");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await violations()).toEqual([]);

    // ログイン（Supabase への通信）から、同意の画面まで
    await loginWithEmail(page, uniqueEmail("csp"));
    await expect(page).toHaveURL(/\/onboarding/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await violations()).toEqual([]);
  });
});

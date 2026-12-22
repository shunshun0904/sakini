import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { sendExpoPush, sendWebPush } = vi.hoisted(() => ({
  sendExpoPush: vi.fn(async (m: unknown[]) => ({ sent: m.length, failed: 0, unregistered: [] })),
  sendWebPush: vi.fn(async (m: { to: string }[]) => ({
    sent: 0,
    failed: m.length,
    unregistered: m.map((x) => x.to),
  })),
}));
vi.mock("./expo-push", () => ({ sendExpoPush }));
vi.mock("./web-push", async (original) => ({
  ...(await original<typeof import("./web-push")>()),
  sendWebPush,
}));
const { pushSettings, sendPush, webPushPublicKey } = await import("./push-settings");

const KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"; // RFC 8291 の例の値
const APP = { to: "ExponentPushToken[a]", title: "t", body: "b", url: "/" };
const WEB = { ...APP, to: "webpush:x" };

describe("通知の送り方（設計判断 102・252）", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("何も設定しなければ、送らず、画面にも出さない", () => {
    vi.stubEnv("PUSH_ENABLED", "false");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(pushSettings()).toBeNull();
    expect(webPushPublicKey()).toBeNull();
  });

  it("鍵だけを入れたら、iPhone の Web にだけ送る（アプリの宛先には何もしない）", async () => {
    vi.stubEnv("PUSH_ENABLED", "false");
    vi.stubEnv("VAPID_PRIVATE_KEY", KEY);
    const settings = pushSettings()!;
    expect(settings.expo).toBeNull();
    expect(webPushPublicKey()).toMatch(/^B[\w-]{86}$/);
    await expect(sendPush([APP, WEB], settings)).resolves.toEqual({
      sent: 0,
      failed: 1,
      unregistered: ["webpush:x"],
    });
    expect(sendExpoPush).not.toHaveBeenCalled();
  });

  it("両方を使うときは、宛先の形で分けて送り、数を足す", async () => {
    vi.stubEnv("PUSH_ENABLED", "true");
    vi.stubEnv("VAPID_PRIVATE_KEY", KEY);
    await expect(sendPush([APP, WEB], pushSettings()!)).resolves.toMatchObject({
      sent: 1,
      failed: 1,
    });
    expect(sendExpoPush.mock.calls[0]![0]).toEqual([APP]);
    expect(sendWebPush.mock.calls[0]![0]).toEqual([WEB]);
  });

  it("鍵の形が違えば、画面に出さない", () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "short");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(webPushPublicKey()).toBeNull();
    error.mockRestore();
  });
});

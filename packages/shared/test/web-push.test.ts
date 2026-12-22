import { describe, expect, it } from "vitest";
import { parseWebPushToken, pushTokenRequestSchema, webPushToken } from "../src";

const p256dh = `B${"a".repeat(86)}`;
const auth = "b".repeat(22);
const endpoint = "https://web.push.apple.com/QExample:1";
const token = webPushToken({ endpoint, p256dh, auth });

describe("iPhone の Web の通知の宛先（設計判断 252）", () => {
  it("1つの文字列にして、元に戻せる", () => {
    expect(parseWebPushToken(token)).toEqual({ endpoint, p256dh, auth });
  });

  it.each([
    "http://web.push.apple.com/a",
    "https://push.apple.com.example.com/a",
    "https://example.com/push.apple.com/a",
    "https://user@web.push.apple.com/a",
    "https://web.push.apple.com:8443/a",
    "https://127.0.0.1/a",
    "https://web.push.apple.com/a b",
  ])("Apple のほかの送り先は受け付けない：%s", (url) => {
    expect(parseWebPushToken(webPushToken({ endpoint: url, p256dh, auth }))).toBeNull();
  });

  it("鍵の形が違う・長すぎるものは受け付けない", () => {
    expect(parseWebPushToken(webPushToken({ endpoint, p256dh: "short", auth }))).toBeNull();
    expect(parseWebPushToken(webPushToken({ endpoint, p256dh, auth: "short" }))).toBeNull();
    expect(parseWebPushToken(token + "a".repeat(1000))).toBeNull();
  });

  it("登録は、端末の種類と宛先の形が合うときだけ", () => {
    expect(pushTokenRequestSchema.safeParse({ token, platform: "web" }).success).toBe(true);
    expect(pushTokenRequestSchema.safeParse({ token, platform: "ios" }).success).toBe(false);
    expect(
      pushTokenRequestSchema.safeParse({ token: "ExponentPushToken[a]", platform: "web" }).success,
    ).toBe(false);
  });
});

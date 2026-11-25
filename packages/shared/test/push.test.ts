import { describe, expect, it } from "vitest";
import {
  isExpoPushToken,
  pushTokenDeleteRequestSchema,
  pushTokenRequestSchema,
  settingsUpdateRequestSchema,
} from "../src";

describe("アプリのプッシュ通知の宛先（設計判断 102）", () => {
  it("Expo の宛先の形だけを受け付ける（公式のサーバー用 SDK の isExpoPushToken と同じ）", () => {
    expect(isExpoPushToken("ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]")).toBe(true);
    expect(isExpoPushToken("ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]")).toBe(true);
    expect(isExpoPushToken("0f6a3b12-1c2d-4e5f-8a9b-0c1d2e3f4a5b")).toBe(true);
    expect(isExpoPushToken("ExponentPushToken[]")).toBe(false);
    expect(isExpoPushToken("ExponentPushToken[a b]")).toBe(false);
    expect(isExpoPushToken("fcm-device-token")).toBe(false);
  });

  it("登録は宛先と端末の種類、削除は宛先だけ", () => {
    const token = "ExponentPushToken[abcdefghijklmnop]";
    expect(pushTokenRequestSchema.parse({ token: ` ${token} `, platform: "android" })).toEqual({
      token,
      platform: "android",
    });
    expect(pushTokenRequestSchema.safeParse({ token, platform: "web" }).success).toBe(false);
    expect(
      pushTokenRequestSchema.safeParse({
        token: `ExponentPushToken[${"a".repeat(200)}]`,
        platform: "android",
      }).success,
    ).toBe(false);
    expect(pushTokenDeleteRequestSchema.parse({ token })).toEqual({ token });
  });

  it("設定でプッシュ通知だけを切り替えられる", () => {
    expect(settingsUpdateRequestSchema.parse({ pushNotifications: false })).toEqual({
      pushNotifications: false,
    });
    expect(settingsUpdateRequestSchema.safeParse({}).success).toBe(false);
  });
});

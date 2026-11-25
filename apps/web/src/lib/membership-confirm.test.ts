import { describe, expect, it } from "vitest";
import { MEMBERSHIP_CONFIRM_PATH, membershipConfirmUrl } from "./membership-confirm";

describe("最終確認画面の URL（設計判断 110）", () => {
  it("申し込みの後に戻る画面を付ける（付けなければマイページへ戻る）", () => {
    expect(MEMBERSHIP_CONFIRM_PATH).toBe("/membership/confirm");
    expect(membershipConfirmUrl()).toBe("/membership/confirm");
    expect(membershipConfirmUrl("/messages/abc?x=1")).toBe(
      "/membership/confirm?returnTo=%2Fmessages%2Fabc%3Fx%3D1",
    );
  });
});

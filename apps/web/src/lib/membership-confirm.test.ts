import { describe, expect, it } from "vitest";
import {
  MEMBERSHIP_CONFIRM_PATH,
  membershipConfirmUrl,
  selectedPlanMonths,
} from "./membership-confirm";

describe("最終確認画面の URL（設計判断 110）", () => {
  it("申し込みの後に戻る画面を付ける（付けなければマイページへ戻る）", () => {
    expect(MEMBERSHIP_CONFIRM_PATH).toBe("/membership/confirm");
    expect(membershipConfirmUrl()).toBe("/membership/confirm");
    expect(membershipConfirmUrl("/messages/abc?x=1")).toBe(
      "/membership/confirm?returnTo=%2Fmessages%2Fabc%3Fx%3D1",
    );
  });

  it("選んだプランを付ける（設計判断 131）", () => {
    expect(membershipConfirmUrl(undefined, 12)).toBe("/membership/confirm?plan=12");
    expect(membershipConfirmUrl("/mypage", 3)).toBe(
      "/membership/confirm?plan=3&returnTo=%2Fmypage",
    );
  });
});

describe("最終確認画面で選ぶプラン（設計判断 131）", () => {
  const all = [1, 3, 6, 12] as const;

  it("URL のプランが出しているものなら、それを選ぶ", () => {
    expect(selectedPlanMonths("12", all)).toBe(12);
    expect(selectedPlanMonths("3", [1, 3])).toBe(3);
  });

  it("形が違う・出していないプランなら、月額（出しているプランの最初）", () => {
    expect(selectedPlanMonths(undefined, all)).toBe(1);
    expect(selectedPlanMonths("2", all)).toBe(1);
    expect(selectedPlanMonths("12", [1, 3])).toBe(1);
    expect(selectedPlanMonths(["12", "3"], all)).toBe(1);
    expect(selectedPlanMonths("12abc", all)).toBe(1);
    expect(selectedPlanMonths("012", all)).toBe(1);
  });
});

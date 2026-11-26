import { describe, expect, it } from "vitest";
import { withdrawalChoiceRequestSchema } from "../src/api/schemas";
import {
  WITHDRAWAL_CHOICES,
  WITHDRAWAL_CHOICE_TEXT,
  cancellableMembership,
  needsWithdrawalChoice,
  withdrawalOptions,
} from "../src/withdrawal";

describe("退会の手前の画面（設計判断 125）", () => {
  it("有料会員だけやめるは、続いていてまだ解約していない有料会員にだけ出す", () => {
    expect(cancellableMembership(null)).toBeNull();
    expect(
      cancellableMembership({ provider: "stripe", status: "active", cancel_at_period_end: false }),
    ).toBe("stripe");
    expect(
      cancellableMembership({ provider: "stripe", status: "trialing", cancel_at_period_end: null }),
    ).toBe("stripe");
    expect(
      cancellableMembership({
        provider: "google_play",
        status: "past_due",
        cancel_at_period_end: false,
      }),
    ).toBe("google_play");
    // 解約の予約が済んでいる・終わっている・始まっていない有料会員には出さない
    expect(
      cancellableMembership({ provider: "stripe", status: "active", cancel_at_period_end: true }),
    ).toBeNull();
    for (const status of ["canceled", "incomplete", "incomplete_expired", "unpaid"]) {
      expect(
        cancellableMembership({ provider: "stripe", status, cancel_at_period_end: false }),
      ).toBeNull();
    }
  });

  it("お休みは利用中の人だけ、有料会員だけやめるは解約できる人だけに出し、退会するは必ず出す", () => {
    expect(withdrawalOptions({ canPause: true, paused: false, membership: null })).toEqual([
      "pause",
      "withdraw",
    ]);
    expect(withdrawalOptions({ canPause: true, paused: false, membership: "stripe" })).toEqual([
      "pause",
      "end_membership",
      "withdraw",
    ]);
    // お休み中の人にはお休みを出さない
    expect(withdrawalOptions({ canPause: true, paused: true, membership: "google_play" })).toEqual([
      "end_membership",
      "withdraw",
    ]);
    // 登録の途中の人（お休みにできない）で有料会員でもなければ、退会するだけ
    expect(withdrawalOptions({ canPause: false, paused: false, membership: null })).toEqual([
      "withdraw",
    ]);
  });

  it("退会のほかに選べるものがなければ、選ぶ画面を出さずに退会の確認へ進む（手順を増やさない）", () => {
    expect(needsWithdrawalChoice(["withdraw"])).toBe(false);
    expect(needsWithdrawalChoice(["pause", "withdraw"])).toBe(true);
    expect(needsWithdrawalChoice(["end_membership", "withdraw"])).toBe(true);
  });

  it("3つの選択肢すべてに名前と説明がある", () => {
    for (const choice of WITHDRAWAL_CHOICES) {
      expect(WITHDRAWAL_CHOICE_TEXT.options[choice].label).not.toBe("");
      expect(WITHDRAWAL_CHOICE_TEXT.options[choice].description).not.toBe("");
    }
  });

  it("送れるのは決まった3つの値だけ", () => {
    for (const choice of WITHDRAWAL_CHOICES) {
      expect(withdrawalChoiceRequestSchema.safeParse({ choice }).success).toBe(true);
    }
    expect(withdrawalChoiceRequestSchema.safeParse({ choice: "stay" }).success).toBe(false);
    expect(withdrawalChoiceRequestSchema.safeParse({}).success).toBe(false);
  });
});

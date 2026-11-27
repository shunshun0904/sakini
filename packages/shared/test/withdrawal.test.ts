import { describe, expect, it } from "vitest";
import { withdrawalChoiceRequestSchema } from "../src/api/schemas";
import {
  WITHDRAWAL_CHOICES,
  WITHDRAWAL_CHOICE_TEXT,
  cancellableMembership,
  needsWithdrawalChoice,
  withdrawalOptions,
  withdrawalRefundNotice,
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

describe("退会の確認に出す、3・6・12か月のプランの返金の案内（設計判断 133）", () => {
  // 日本時間の 2027年1月31日 10:00 に更新（期間は 2026年1月31日から）
  const twelveMonths = {
    status: "active",
    plan_months: 12,
    current_period_end: "2027-01-31T01:00:00.000Z",
  };

  it("今日退会したときの返金の目安と、請求の仕方を出す（値引きのない額を払ったとして数える）", () => {
    const notice = withdrawalRefundNotice(twelveMonths, new Date("2026-03-10T03:00:00.000Z"));
    expect(notice?.title).toBe("12か月プランの期間の途中で退会するときの返金");
    expect(notice?.text).toContain("今日退会すると、返金の目安は 16,800円 です");
    expect(notice?.text).toContain(
      "12か月プランの 23,760円 から、2,980円 × 2か月分（1か月に満たない日は1か月）と事務手数料 1,000円 を引いた額",
    );
    expect(notice?.text).toContain("退会した後に、お問い合わせフォームからご請求ください");
    expect(notice?.text).toContain("友だち紹介の値引きがあったときは、お支払いの額で計算します");
  });

  it("今日は日本時間の日付で数える（運営の画面「返金の計算」と同じ）", () => {
    // 日本時間の 2026年2月28日 0:30（UTC ではまだ2月27日）は、2か月目に入っている
    expect(
      withdrawalRefundNotice(twelveMonths, new Date("2026-02-27T15:30:00.000Z"))?.text,
    ).toContain("返金の目安は 16,800円");
    expect(
      withdrawalRefundNotice(twelveMonths, new Date("2026-02-27T14:30:00.000Z"))?.text,
    ).toContain("返金の目安は 19,780円");
  });

  it("使った分と手数料を引くと0円以下なら、返金がないことを知らせる", () => {
    const notice = withdrawalRefundNotice(
      { status: "active", plan_months: 3, current_period_end: "2026-04-01T01:00:00.000Z" },
      new Date("2026-03-02T03:00:00.000Z"),
    );
    expect(notice?.title).toBe("3か月プランの期間の途中で退会するときの返金");
    expect(notice?.text).toContain("今日退会すると、返金はありません");
    expect(notice?.text).not.toContain("ご請求ください");
  });

  it("月額のプラン・有料会員でない人・今の期間を払っていない人・期間の外には出さない", () => {
    const now = new Date("2026-03-10T03:00:00.000Z");
    expect(withdrawalRefundNotice(null, now)).toBeNull();
    expect(withdrawalRefundNotice({ ...twelveMonths, plan_months: 1 }, now)).toBeNull();
    expect(withdrawalRefundNotice({ ...twelveMonths, plan_months: null }, now)).toBeNull();
    for (const status of ["trialing", "past_due", "canceled", "incomplete"]) {
      expect(withdrawalRefundNotice({ ...twelveMonths, status }, now)).toBeNull();
    }
    expect(withdrawalRefundNotice({ ...twelveMonths, current_period_end: null }, now)).toBeNull();
    expect(
      withdrawalRefundNotice({ ...twelveMonths, current_period_end: "not a date" }, now),
    ).toBeNull();
    // 更新日を過ぎている（決済サービスの知らせがまだ届いていない）ときも出さない
    expect(withdrawalRefundNotice(twelveMonths, new Date("2027-02-01T03:00:00.000Z"))).toBeNull();
  });
});

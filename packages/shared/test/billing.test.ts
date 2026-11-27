import { describe, expect, it } from "vitest";
import {
  GOOGLE_PLAY_BASE_PLAN_IDS,
  MEMBERSHIP_MONTHLY_YEN,
  MEMBERSHIP_PLAN_MONTHS,
  MEMBERSHIP_PLANS,
  MEMBERSHIP_PRICE_LABEL,
  MEMBERSHIP_REFUND_FEE_YEN,
  PLAN_COLUMNS,
  PLAN_ROWS,
  formatYen,
  isMembershipPlanMonths,
  japanCalendarDay,
  membershipPeriodStart,
  membershipPlan,
  membershipPlanMonthsOfBasePlan,
  membershipPlanName,
  membershipPlanPriceLabel,
  membershipRefundBreakdown,
  membershipRefundYen,
  membershipUsedMonths,
  messagingIsFree,
  planColumnFor,
  toMessagingAccessReason,
} from "../src/billing";

const row = (id: (typeof PLAN_ROWS)[number]["id"]) => {
  const found = PLAN_ROWS.find((r) => r.id === id);
  if (!found) throw new Error(`row ${id} not found`);
  return found;
};

describe("料金のきまり", () => {
  it("本マッチング後のメッセージが無料なのは女性だけ", () => {
    expect(messagingIsFree("female")).toBe(true);
    expect(messagingIsFree("male")).toBe(false);
    expect(messagingIsFree("other")).toBe(false);
    expect(messagingIsFree(null)).toBe(false);
  });
});

describe("料金プランの比較の表", () => {
  it("すべての行に、すべての列の値がある", () => {
    for (const r of PLAN_ROWS) {
      for (const c of PLAN_COLUMNS) expect(r.cells[c.id]).toBeDefined();
    }
  });

  it("AIマッチングと本マッチングは、どの列でも無料で使える", () => {
    for (const id of ["ai_matching", "main_matching", "message_count"] as const) {
      expect(Object.values(row(id).cells).every((v) => v === true)).toBe(true);
    }
  });

  it("メッセージの行は、料金のきまり（女性は無料、ほかは有料会員だけ）と一致する", () => {
    expect(row("messaging").cells).toEqual({
      female: messagingIsFree("female"),
      free: messagingIsFree("male"),
      member: true,
    });
  });

  it("写真は男女とも任意なので、比較の表には出さない", () => {
    expect(PLAN_ROWS.map((r) => r.label)).not.toContain("顔写真");
  });
});

describe("有料会員の料金", () => {
  it("月額 2,980円（税込）", () => {
    expect(MEMBERSHIP_MONTHLY_YEN).toBe(2980);
    expect(MEMBERSHIP_PRICE_LABEL).toBe("月額 2,980円（税込）");
  });

  it("金額は3桁ごとに区切る", () => {
    expect(formatYen(0)).toBe("0円");
    expect(formatYen(980)).toBe("980円");
    expect(formatYen(2980)).toBe("2,980円");
    expect(formatYen(1234567)).toBe("1,234,567円");
  });
});

describe("toMessagingAccessReason", () => {
  it("messaging_access() の理由をそろえる（知らない値は none）", () => {
    expect(toMessagingAccessReason("beta")).toBe("beta");
    expect(toMessagingAccessReason("female")).toBe("female");
    expect(toMessagingAccessReason("unknown")).toBe("none");
    expect(toMessagingAccessReason(undefined)).toBe("none");
  });
});

describe("planColumnFor", () => {
  it("messaging_access() の理由から、本人の列を選ぶ", () => {
    expect(planColumnFor("female")).toBe("female");
    expect(planColumnFor("subscribed")).toBe("member");
    expect(planColumnFor("none")).toBe("free");
    // β版の期間中は、正式公開の後に当てはまる列（無料会員）を示す
    expect(planColumnFor("beta")).toBe("free");
  });
});

describe("有料会員のプラン（設計判断 131）", () => {
  it("月額と3・6・12か月。1か月あたりの額 × 月数が、まとめて払う額になる", () => {
    expect(MEMBERSHIP_PLANS.map((p) => [p.months, p.totalYen, p.perMonthYen])).toEqual([
      [1, 2980, 2980],
      [3, 8040, 2680],
      [6, 14280, 2380],
      [12, 23760, 1980],
    ]);
    for (const plan of MEMBERSHIP_PLANS) expect(plan.perMonthYen * plan.months).toBe(plan.totalYen);
    // 特定商取引法の特定継続的役務（結婚相手紹介は2か月超かつ5万円超）の金額の条件に当たらない
    for (const plan of MEMBERSHIP_PLANS) expect(plan.totalYen).toBeLessThanOrEqual(50_000);
  });

  it("プランの期間は 1・3・6・12 だけ", () => {
    expect(MEMBERSHIP_PLAN_MONTHS).toEqual([1, 3, 6, 12]);
    expect(isMembershipPlanMonths(12)).toBe(true);
    expect(isMembershipPlanMonths(2)).toBe(false);
    expect(isMembershipPlanMonths("12")).toBe(false);
    expect(() => membershipPlan(2 as never)).toThrow();
  });

  it("料金の表示：月額はいままでどおり、長いプランは総額と1か月あたりの額", () => {
    expect(membershipPlanPriceLabel(1)).toBe(MEMBERSHIP_PRICE_LABEL);
    expect(membershipPlanPriceLabel(3)).toBe("3か月 8,040円（税込・1か月あたり 2,680円）");
    expect(membershipPlanPriceLabel(12)).toBe("12か月 23,760円（税込・1か月あたり 1,980円）");
    // アプリでは、ストアが出す料金をそのまま出す
    expect(membershipPlanPriceLabel(6, "￥14,280")).toBe(
      "6か月 ￥14,280（税込・1か月あたり 2,380円）",
    );
    expect(membershipPlanName(6)).toBe("6か月プラン");
  });

  it("Google Play の基本プランの ID は、Play Console の決まり（先頭は数字か英小文字、数字・英小文字・ハイフン）に合う", () => {
    for (const months of MEMBERSHIP_PLAN_MONTHS) {
      const id = GOOGLE_PLAY_BASE_PLAN_IDS[months];
      expect(id).toMatch(/^[0-9a-z][0-9a-z-]*$/);
      expect(membershipPlanMonthsOfBasePlan(id)).toBe(months);
    }
    expect(new Set(Object.values(GOOGLE_PLAY_BASE_PLAN_IDS)).size).toBe(4);
    expect(membershipPlanMonthsOfBasePlan("yearly")).toBeNull();
    expect(membershipPlanMonthsOfBasePlan(undefined)).toBeNull();
  });
});

describe("3・6・12か月のプランを途中でやめたときの返金（オーナーの判断 2026-11-27）", () => {
  const start = new Date("2026-01-15T03:00:00.000Z");

  it("使った月数は、1か月に満たない日を1か月と数える（プランの月数まで）", () => {
    expect(membershipUsedMonths(start, new Date("2026-01-15T03:00:00.000Z"), 12)).toBe(0);
    expect(membershipUsedMonths(start, new Date("2026-01-15T03:00:01.000Z"), 12)).toBe(1);
    expect(membershipUsedMonths(start, new Date("2026-02-15T03:00:00.000Z"), 12)).toBe(1);
    expect(membershipUsedMonths(start, new Date("2026-02-15T03:00:01.000Z"), 12)).toBe(2);
    expect(membershipUsedMonths(start, new Date("2026-08-01T00:00:00.000Z"), 12)).toBe(7);
    expect(membershipUsedMonths(start, new Date("2027-06-01T00:00:00.000Z"), 12)).toBe(12);
    expect(membershipUsedMonths(start, new Date("2026-06-01T00:00:00.000Z"), 3)).toBe(3);
  });

  it("月末から始まった期間は、短い月の最後の日を1か月とする", () => {
    const endOfJanuary = new Date("2026-01-31T00:00:00.000Z");
    expect(membershipUsedMonths(endOfJanuary, new Date("2026-02-28T00:00:00.000Z"), 3)).toBe(1);
    expect(membershipUsedMonths(endOfJanuary, new Date("2026-03-01T00:00:00.000Z"), 3)).toBe(2);
    expect(membershipPeriodStart(new Date("2027-01-31T00:00:00.000Z"), 12).toISOString()).toBe(
      "2026-01-31T00:00:00.000Z",
    );
    expect(membershipPeriodStart(new Date("2026-03-31T00:00:00.000Z"), 1).toISOString()).toBe(
      "2026-02-28T00:00:00.000Z",
    );
  });

  it("返金の額 ＝ 払った額 − 2,980円 × 使った月数 − 1,000円（0円以下なら返金しない）", () => {
    expect(MEMBERSHIP_REFUND_FEE_YEN).toBe(1000);
    expect(membershipRefundYen(23760, 1)).toBe(19780);
    expect(membershipRefundYen(23760, 7)).toBe(1900);
    expect(membershipRefundYen(23760, 8)).toBe(0);
    expect(membershipRefundYen(8040, 1)).toBe(4060);
    expect(membershipRefundYen(8040, 2)).toBe(1080);
    expect(membershipRefundYen(14280, 4)).toBe(1360);
    expect(membershipRefundYen(14280, 5)).toBe(0);
    // 月額のプランは、計算すると0円以下なので返金しない
    expect(membershipRefundYen(MEMBERSHIP_MONTHLY_YEN, 1)).toBe(0);
  });

  it("日時は、日本時間の暦の日付（その日の UTC の0時）に直して数える", () => {
    // 日本時間の 2026年3月1日 0:30 は、UTC ではまだ2月28日
    expect(japanCalendarDay(new Date("2026-02-28T15:30:00.000Z")).toISOString()).toBe(
      "2026-03-01T00:00:00.000Z",
    );
    expect(japanCalendarDay(new Date("2026-02-28T14:59:59.999Z")).toISOString()).toBe(
      "2026-02-28T00:00:00.000Z",
    );
  });

  it("内訳：退会した日は、その日の終わりまで使ったものとして数える（運営の画面と退会の確認で同じ）", () => {
    const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
    // 期間は 2026-01-31 から 2027-01-31 まで。3月10日の退会は2か月目の途中なので2か月
    expect(
      membershipRefundBreakdown({
        planMonths: 12,
        paidYen: 23760,
        renewsOn: day("2027-01-31"),
        withdrawnOn: day("2026-03-10"),
      }),
    ).toEqual({
      periodStart: day("2026-01-31"),
      usedMonths: 2,
      usedYen: 5960,
      feeYen: 1000,
      refundYen: 16800,
    });
    // 期間の始めの日の退会でも1か月。2月27日までは1か月、2月28日（1か月目の終わりの日の次）からは2か月
    const used = (withdrawn: string) =>
      membershipRefundBreakdown({
        planMonths: 12,
        paidYen: 23760,
        renewsOn: day("2027-01-31"),
        withdrawnOn: day(withdrawn),
      })?.usedMonths;
    expect(used("2026-01-31")).toBe(1);
    expect(used("2026-02-27")).toBe(1);
    expect(used("2026-02-28")).toBe(2);
    // 期間の外（始めより前・更新日から後）は数えない
    expect(used("2026-01-30")).toBeUndefined();
    expect(used("2027-01-31")).toBeUndefined();
  });
});

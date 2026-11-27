import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MEMBERSHIP_MONTHLY_YEN, MEMBERSHIP_PLANS, MEMBERSHIP_REFUND_FEE_YEN } from "../src";

/**
 * 有料会員のプランの料金（設計判断 131）を Python ワーカーへ JSON で渡す（料金の正は TypeScript 側）。
 * ワーカーは、更新の前のお知らせのメールに額を書くのに使う（設計判断 133）。
 *   更新：pnpm --filter @sakini/shared export:membership-plans
 * ずれているとこのテストが失敗する。
 */
const target = fileURLToPath(
  new URL("../../../apps/worker/src/sakini_worker/membership_plans.json", import.meta.url),
);

describe("有料会員のプランの JSON 書き出し", () => {
  it("ワーカー用の membership_plans.json が最新", () => {
    const json = `${JSON.stringify(
      {
        monthly_yen: MEMBERSHIP_MONTHLY_YEN,
        refund_fee_yen: MEMBERSHIP_REFUND_FEE_YEN,
        plans: MEMBERSHIP_PLANS.map((plan) => ({
          months: plan.months,
          total_yen: plan.totalYen,
          per_month_yen: plan.perMonthYen,
        })),
      },
      null,
      2,
    )}\n`;
    if (process.env.UPDATE_MEMBERSHIP_PLANS_EXPORT === "1") writeFileSync(target, json);
    expect(readFileSync(target, "utf8")).toBe(json);
  });
});

import { describe, expect, it } from "vitest";
import { googlePlayAccountResponseSchema, googlePlayPurchaseRequestSchema } from "../src";

describe("Google Play の定期購入（設計判断 106）", () => {
  it("購入トークンは空でなく、長すぎないものだけ受け付ける（前後の空白は除く）", () => {
    const parse = (purchaseToken: string) =>
      googlePlayPurchaseRequestSchema.safeParse({ productId: "sakini_membership", purchaseToken });
    expect(parse("  abc.def-ghi  ").data?.purchaseToken).toBe("abc.def-ghi");
    expect(parse("").success).toBe(false);
    expect(parse("x".repeat(1001)).success).toBe(false);
    expect(
      googlePlayPurchaseRequestSchema.safeParse({ productId: "", purchaseToken: "abc" }).success,
    ).toBe(false);
  });

  it("購入に付ける ID は UUID の形", () => {
    const ok = {
      productId: "sakini_membership",
      accountId: "0b6f4f0c-6b8f-4d5c-9b55-3c1f0f2b9a11",
    };
    expect(googlePlayAccountResponseSchema.safeParse(ok).success).toBe(true);
    expect(googlePlayAccountResponseSchema.safeParse({ ...ok, accountId: "user-1" }).success).toBe(
      false,
    );
  });
});

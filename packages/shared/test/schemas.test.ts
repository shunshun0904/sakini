import { describe, expect, it } from "vitest";
import {
  TERMS_VERSION,
  ageVerificationRequestSchema,
  consentRequestSchema,
  adminReviewRequestSchema,
} from "../src";

describe("API スキーマ", () => {
  it("同意は5項目すべてが必要", () => {
    const ok = consentRequestSchema.safeParse({
      termsVersion: TERMS_VERSION,
      agreements: {
        terms: true,
        privacy: true,
        ai_proxy_conversation: true,
        conversation_log_sharing: true,
        llm_data_transfer: true,
      },
    });
    expect(ok.success).toBe(true);
    const ng = consentRequestSchema.safeParse({
      termsVersion: TERMS_VERSION,
      agreements: {
        terms: true,
        privacy: true,
        ai_proxy_conversation: true,
        conversation_log_sharing: false,
        llm_data_transfer: true,
      },
    });
    expect(ng.success).toBe(false);
  });

  it("年齢確認は18歳未満の生年月日を受け付けない", () => {
    const base = { documentType: "drivers_license", storagePath: "u/a.jpg" };
    expect(
      ageVerificationRequestSchema.safeParse({ ...base, birthDate: "1990-01-01" }).success,
    ).toBe(true);
    const minor = ageVerificationRequestSchema.safeParse({ ...base, birthDate: "2020-01-01" });
    expect(minor.success).toBe(false);
    expect(minor.error?.issues[0]?.message).toBe("18歳未満の方はご利用いただけません");
  });

  it("却下には理由が必要", () => {
    expect(adminReviewRequestSchema.safeParse({ decision: "approved" }).success).toBe(true);
    expect(adminReviewRequestSchema.safeParse({ decision: "rejected" }).success).toBe(false);
    expect(
      adminReviewRequestSchema.safeParse({ decision: "rejected", rejectReason: "画像が不鮮明" })
        .success,
    ).toBe(true);
  });
});

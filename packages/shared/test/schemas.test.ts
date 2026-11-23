import { describe, expect, it } from "vitest";
import {
  TERMS_VERSION,
  adminReportResolveRequestSchema,
  adminReviewRequestSchema,
  ageVerificationRequestSchema,
  consentRequestSchema,
  proposalRespondRequestSchema,
  reportRequestSchema,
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
    const base = { documentType: "drivers_license", storagePath: "u/a.jpg", selfiePath: "u/b.jpg" };
    expect(
      ageVerificationRequestSchema.safeParse({ ...base, birthDate: "1990-01-01" }).success,
    ).toBe(true);
    const minor = ageVerificationRequestSchema.safeParse({ ...base, birthDate: "2020-01-01" });
    expect(minor.success).toBe(false);
    expect(minor.error?.issues[0]?.message).toBe("18歳未満の方はご利用いただけません");
  });

  it("年齢確認には、書類とは別の自撮り（顔認証）が要る", () => {
    const base = {
      documentType: "drivers_license",
      storagePath: "u/a.jpg",
      birthDate: "1990-01-01",
    };
    expect(ageVerificationRequestSchema.safeParse(base).success).toBe(false);
    const same = ageVerificationRequestSchema.safeParse({ ...base, selfiePath: "u/a.jpg" });
    expect(same.success).toBe(false);
    expect(same.error?.issues[0]?.path).toEqual(["selfiePath"]);
    expect(ageVerificationRequestSchema.safeParse({ ...base, selfiePath: "u/b.jpg" }).success).toBe(
      true,
    );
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

describe("M3 のリクエスト", () => {
  it("提案への回答は、会ってみたい／見送る と本人らしさ1〜5が必要", () => {
    expect(
      proposalRespondRequestSchema.safeParse({ decision: "accepted", likenessRating: 4 }).success,
    ).toBe(true);
    expect(
      proposalRespondRequestSchema.safeParse({ decision: "accepted", likenessRating: 0 }).success,
    ).toBe(false);
    expect(
      proposalRespondRequestSchema.safeParse({ decision: "maybe", likenessRating: 3 }).success,
    ).toBe(false);
  });

  it("通報は理由が必要で、相手はUUID", () => {
    const reportedId = "11111111-1111-4111-8111-111111111111";
    expect(reportRequestSchema.safeParse({ reportedId, reason: "  ", block: false }).success).toBe(
      false,
    );
    expect(
      reportRequestSchema.safeParse({ reportedId, reason: "失礼な発言", block: true }).success,
    ).toBe(true);
    expect(
      reportRequestSchema.safeParse({ reportedId: "x", reason: "失礼な発言", block: true }).success,
    ).toBe(false);
  });

  it("問題なしとして閉じる通報では、利用停止にできない", () => {
    expect(
      adminReportResolveRequestSchema.safeParse({ decision: "dismissed", suspendUser: true })
        .success,
    ).toBe(false);
    expect(
      adminReportResolveRequestSchema.safeParse({ decision: "resolved", suspendUser: true })
        .success,
    ).toBe(true);
  });
});

describe("料金", () => {
  it("女性はメッセージが無料で、顔写真が必須", async () => {
    const { messagingIsFree, photoRequired } = await import("../src");
    expect(messagingIsFree("female")).toBe(true);
    expect(messagingIsFree("male")).toBe(false);
    expect(messagingIsFree("other")).toBe(false);
    expect(photoRequired("female")).toBe(true);
    expect(photoRequired("male")).toBe(false);
  });
});

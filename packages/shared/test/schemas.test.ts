import { describe, expect, it } from "vitest";
import {
  ALL_AGREEMENTS,
  CONSENT_ITEMS,
  CONSENT_ITEM_IDS,
  TERMS_VERSION,
  adminReportResolveRequestSchema,
  adminReviewRequestSchema,
  ageVerificationRequestSchema,
  consentRequestSchema,
  familyNameSchema,
  givenNameSchema,
  emptyAgreements,
  proposalRespondRequestSchema,
  settingsResponseSchema,
  settingsUpdateRequestSchema,
  termsVersionResponseSchema,
} from "../src";

describe("API スキーマ", () => {
  it("同意は5項目すべてが必要（メッセージの確認への同意を含む）", () => {
    expect(CONSENT_ITEM_IDS).toHaveLength(5);
    const ok = consentRequestSchema.safeParse({
      termsVersion: TERMS_VERSION,
      agreements: ALL_AGREEMENTS,
    });
    expect(ok.success).toBe(true);
    for (const id of CONSENT_ITEM_IDS) {
      const ng = consentRequestSchema.safeParse({
        termsVersion: TERMS_VERSION,
        agreements: { ...ALL_AGREEMENTS, [id]: false },
      });
      expect(ng.success).toBe(false);
    }
    expect(Object.values(emptyAgreements()).every((v) => v === false)).toBe(true);
  });

  it("LLM事業者（米国）への送信の同意は、プライバシーポリシーの項目で、送信を含むと明示して取る（設計判断 168）", () => {
    const privacy = CONSENT_ITEMS.find((item) => item.id === "privacy");
    expect(privacy?.label).toContain("米国のLLM事業者への送信を含む");
    expect(privacy?.description).toContain("米国のLLM事業者のAPIへ送ります");
    // 事業者の名前は書かず、国と役割で書く（設計判断 180）
    expect(privacy?.description).not.toContain("Anthropic");
    expect(privacy?.description).toContain("学習に使われない契約");
    expect(privacy?.description).toContain("ポリシーの「3. 外部の事業者への送信」");
    expect(CONSENT_ITEM_IDS).not.toContain("llm_data_transfer");
  });

  it("同意で送る版が、サーバーのいまの版でなければ断る（設計判断 175）", () => {
    for (const termsVersion of ["2026-01-01", "old", 20261130]) {
      const parsed = consentRequestSchema.safeParse({ termsVersion, agreements: ALL_AGREEMENTS });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.path).toEqual(["termsVersion"]);
      expect(parsed.error?.issues[0]?.message).toBe(
        "規約が更新されています。画面を更新してください",
      );
    }
  });

  it("いまの規約の版（GET /api/consent）は、改定した日の形（YYYY-MM-DD）だけ受け付ける（設計判断 175）", () => {
    expect(termsVersionResponseSchema.safeParse({ termsVersion: TERMS_VERSION }).success).toBe(
      true,
    );
    expect(termsVersionResponseSchema.safeParse({ termsVersion: "old" }).success).toBe(false);
    expect(termsVersionResponseSchema.safeParse({ termsVersion: "2026-11-30x" }).success).toBe(
      false,
    );
    expect(termsVersionResponseSchema.safeParse({}).success).toBe(false);
  });

  it("以前のアプリが送る llm_data_transfer が付いていても受け付け、取り除く", () => {
    const parsed = consentRequestSchema.safeParse({
      termsVersion: TERMS_VERSION,
      agreements: { ...ALL_AGREEMENTS, llm_data_transfer: true },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.agreements).toEqual(ALL_AGREEMENTS);
  });

  it("年齢確認は18歳未満の生年月日を受け付けない", () => {
    const base = {
      documentType: "drivers_license",
      storagePath: "u/a.jpg",
      selfiePath: "u/b.jpg",
      familyName: "山田",
    };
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
      familyName: "山田",
    };
    expect(ageVerificationRequestSchema.safeParse(base).success).toBe(false);
    const same = ageVerificationRequestSchema.safeParse({ ...base, selfiePath: "u/a.jpg" });
    expect(same.success).toBe(false);
    expect(same.error?.issues[0]?.path).toEqual(["selfiePath"]);
    expect(ageVerificationRequestSchema.safeParse({ ...base, selfiePath: "u/b.jpg" }).success).toBe(
      true,
    );
  });

  it("年齢確認には、書類のとおりの姓が要る（名は空でもよい。設計判断 188）", () => {
    const base = {
      documentType: "passport",
      storagePath: "u/a.jpg",
      selfiePath: "u/b.jpg",
      birthDate: "1990-01-01",
    };
    expect(ageVerificationRequestSchema.safeParse(base).success).toBe(false);
    const blank = ageVerificationRequestSchema.safeParse({ ...base, familyName: "  " });
    expect(blank.error?.issues[0]?.path).toEqual(["familyName"]);
    expect(blank.error?.issues[0]?.message).toBe("姓を入れてください");
    const parsed = ageVerificationRequestSchema.parse({ ...base, familyName: " SUKARNO " });
    expect(parsed.familyName).toBe("SUKARNO");
    expect(parsed.givenName).toBe("");
    expect(
      ageVerificationRequestSchema.parse({ ...base, familyName: "山田", givenName: "太郎" })
        .givenName,
    ).toBe("太郎");
  });

  it("氏名はどの国の文字でもよく、区切りの記号も使える。数字や記号だけははじく", () => {
    for (const name of [
      "山田",
      "やまだ",
      "ヤマダ",
      "YAMADA",
      "O'Neil",
      "Mary-Jane",
      "Mary Jane",
      "ジョン・スミス",
      "ジョン＝スミス",
      "José",
      "김",
      "Nguyễn",
      "髙橋",
      "𠮷田",
    ]) {
      expect(familyNameSchema.safeParse(name).success, name).toBe(true);
    }
    for (const name of ["12345", "山田1", "-山田", "・", "山田!", "山田\n太郎", "a".repeat(51)]) {
      expect(familyNameSchema.safeParse(name).success, name).toBe(false);
    }
    expect(familyNameSchema.safeParse("山田1").error?.issues[0]?.message).toBe(
      "姓は、書類に書かれているとおりに文字で入れてください（数字や記号は使えません）",
    );
    expect(givenNameSchema.safeParse("").success).toBe(true);
    expect(givenNameSchema.safeParse("太郎2").error?.issues[0]?.message).toContain("名は");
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

  it("設定で、毎晩の自動のAIマッチングを切り替えられる（設計判断 197）", () => {
    expect(settingsUpdateRequestSchema.safeParse({ autoMatching: false }).success).toBe(true);
    expect(settingsUpdateRequestSchema.safeParse({ autoMatching: "no" }).success).toBe(false);
    expect(settingsUpdateRequestSchema.safeParse({}).success).toBe(false);
    const base = {
      emailNotifications: true,
      pushNotifications: true,
      discoverable: true,
      researchParticipation: true,
      aiChatOpen: true,
      status: "active",
    };
    // 前の版のサーバーが返さないときは、オン（既定）として読む
    expect(settingsResponseSchema.parse(base).autoMatching).toBe(true);
    expect(settingsResponseSchema.parse({ ...base, autoMatching: false }).autoMatching).toBe(false);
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
  it("女性はメッセージが無料", async () => {
    const { messagingIsFree } = await import("../src");
    expect(messagingIsFree("female")).toBe(true);
    expect(messagingIsFree("male")).toBe(false);
    expect(messagingIsFree("other")).toBe(false);
  });
});

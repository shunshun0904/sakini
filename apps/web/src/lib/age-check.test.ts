import { describe, expect, it } from "vitest";
import {
  ageCheckAgreement,
  ageCheckOutcomeLabel,
  ageCheckReasonLabel,
  detectedPoseLabel,
} from "./age-check";

describe("年齢確認の機械の確認（設計判断 174）", () => {
  it("結果と理由を日本語で出す（知らない言葉はそのまま）", () => {
    expect(ageCheckOutcomeLabel("pass")).toBe("3つとも確かめられた");
    expect(ageCheckOutcomeLabel("other")).toBe("other");
    expect(ageCheckReasonLabel("face_mismatch")).toBe("書類の顔と似ている度合いが、基準より低い");
    expect(ageCheckReasonLabel("new_reason")).toBe("new_reason");
  });

  it("見分けた手の形を、指定のポーズと同じ言葉で出す", () => {
    expect(detectedPoseLabel("peace")).toBe("✌️ ピースサインを顔の横に");
    expect(detectedPoseLabel("unclear")).toBe("はっきりしない");
    expect(detectedPoseLabel("none")).toBe("手が写っていない、またはどれでもない");
    expect(detectedPoseLabel(null)).toBe("—");
  });

  it("機械の結果と運営の判断を突き合わせる", () => {
    const agreement = ageCheckAgreement([
      { outcome: "pass", decision: "approved", item_count: 8 },
      { outcome: "pass", decision: "rejected", item_count: 1 },
      { outcome: "pass", decision: "pending", item_count: 2 },
      { outcome: "review", decision: "approved", item_count: 3 },
      { outcome: "review", decision: "rejected", item_count: 4 },
      { outcome: "error", decision: "pending", item_count: 1 },
      { outcome: "unknown", decision: "approved", item_count: 9 },
    ]);
    expect(agreement.counts.pass).toEqual({ pending: 2, approved: 8, rejected: 1 });
    expect(agreement.counts.review).toEqual({ pending: 0, approved: 3, rejected: 4 });
    expect(agreement.counts.error).toEqual({ pending: 1, approved: 0, rejected: 0 });
    expect(agreement.passButRejected).toBe(1);
    expect(agreement.passDecided).toBe(9);
    expect(agreement.approved).toBe(11);
    expect(agreement.approvedAndPassed).toBe(8);
  });

  it("結果がなければすべて0", () => {
    const agreement = ageCheckAgreement([]);
    expect(agreement.approved).toBe(0);
    expect(agreement.counts.review.rejected).toBe(0);
  });
});

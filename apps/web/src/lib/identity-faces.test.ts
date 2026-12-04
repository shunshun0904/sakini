import { describe, expect, it } from "vitest";
import { collectFaceChecks, faceMatchedUserIds, type FaceCheckRow } from "./identity-faces";

function row(overrides: Partial<FaceCheckRow> & { verification_id: string }): FaceCheckRow {
  return {
    indexed_at: "2026-12-04T10:00:00+09:00",
    face_found: true,
    matched_user_id: null,
    matched_status: null,
    similarity: null,
    ...overrides,
  };
}

describe("顔の数値の照らし合わせの結果を、申請ごとにまとめる（設計判断 189）", () => {
  it("途中・顔なし・似ている人なしを見分ける", () => {
    const checks = collectFaceChecks([
      row({ verification_id: "v-waiting", indexed_at: null, face_found: false }),
      row({ verification_id: "v-no-face", face_found: false }),
      row({ verification_id: "v-clear" }),
    ]);

    expect(checks.get("v-waiting")).toEqual({ state: "waiting" });
    expect(checks.get("v-no-face")).toEqual({ state: "no_face" });
    expect(checks.get("v-clear")).toEqual({ state: "done", matches: [] });
    expect(checks.has("v-unclaimed")).toBe(false);
  });

  it("似ている人を、利用停止・登録済み・審査待ちの順に、同じ区分では似ている度合いの高い順に並べる", () => {
    const checks = collectFaceChecks([
      row({
        verification_id: "v1",
        matched_user_id: "u-pending",
        matched_status: "pending",
        similarity: 99.9,
      }),
      row({
        verification_id: "v1",
        matched_user_id: "u-low",
        matched_status: "registered",
        similarity: 91.2,
      }),
      row({
        verification_id: "v1",
        matched_user_id: "u-banned",
        matched_status: "unavailable",
        similarity: 90.5,
      }),
      row({
        verification_id: "v1",
        matched_user_id: "u-high",
        matched_status: "registered",
        similarity: 98.75,
      }),
    ]);

    const check = checks.get("v1");
    expect(check?.state).toBe("done");
    expect(check?.state === "done" ? check.matches : []).toEqual([
      { userId: "u-banned", kind: "unavailable", similarity: 90.5 },
      { userId: "u-high", kind: "registered", similarity: 98.75 },
      { userId: "u-low", kind: "registered", similarity: 91.2 },
      { userId: "u-pending", kind: "pending", similarity: 99.9 },
    ]);
  });

  it("知らない区分と、同じ人の重なりは入れない", () => {
    const checks = collectFaceChecks([
      row({
        verification_id: "v1",
        matched_user_id: "u1",
        matched_status: "registered",
        similarity: 95,
      }),
      row({
        verification_id: "v1",
        matched_user_id: "u1",
        matched_status: "pending",
        similarity: 97,
      }),
      row({
        verification_id: "v1",
        matched_user_id: "u2",
        matched_status: "other",
        similarity: 99,
      }),
    ]);

    expect(checks.get("v1")).toEqual({
      state: "done",
      matches: [{ userId: "u1", kind: "registered", similarity: 95 }],
    });
  });

  it("似ている人の利用者の ID を、重ならないように集める", () => {
    const checks = collectFaceChecks([
      row({
        verification_id: "v1",
        matched_user_id: "u1",
        matched_status: "registered",
        similarity: 95,
      }),
      row({
        verification_id: "v2",
        matched_user_id: "u1",
        matched_status: "registered",
        similarity: 93,
      }),
      row({
        verification_id: "v2",
        matched_user_id: "u2",
        matched_status: "pending",
        similarity: 92,
      }),
      row({ verification_id: "v3", indexed_at: null, face_found: false }),
    ]);

    expect(faceMatchedUserIds(checks).sort()).toEqual(["u1", "u2"]);
  });
});

import { describe, expect, it } from "vitest";
import { SELFIE_POSES, isSelfiePose, selfiePoseOf } from "../src/face-check";

describe("顔認証のポーズ", () => {
  it("DB の selfie_challenges と同じ5種類", () => {
    expect(SELFIE_POSES.map((p) => p.value)).toEqual([
      "peace",
      "thumbs_up",
      "open_palm",
      "index_up",
      "point_cheek",
    ]);
  });

  it("知らない値はポーズとして扱わない", () => {
    expect(isSelfiePose("peace")).toBe(true);
    expect(isSelfiePose("wink")).toBe(false);
    expect(selfiePoseOf("thumbs_up")?.label).toBe("親指を立てて（グッドの形）顔の横に");
    expect(selfiePoseOf(null)).toBeNull();
  });
});

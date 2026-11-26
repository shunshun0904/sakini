import { describe, expect, it } from "vitest";
import {
  discoverBonusResponseSchema,
  discoverQuerySchema,
  discoverResponseSchema,
  pickRequestSchema,
  settingsUpdateRequestSchema,
} from "../src/api/schemas";
import {
  DISCOVER_AGE_CHOICES,
  DISCOVER_AGE_RANGE,
  appendDiscoverItems,
  isPhotoPreview,
  marriageIntentLabel,
  priorityLabels,
} from "../src/discover";

describe("さがす（設計判断 122）", () => {
  it("一覧の問い合わせ：年齢・居住地・ページは任意で、空は指定なしにする", () => {
    expect(discoverQuerySchema.parse({})).toEqual({});
    expect(discoverQuerySchema.parse({ minAge: "", maxAge: "", prefecture: "", page: "" })).toEqual(
      {},
    );
    expect(
      discoverQuerySchema.parse({ minAge: "25", maxAge: "35", prefecture: "13", page: "2" }),
    ).toEqual({ minAge: 25, maxAge: 35, prefecture: "13", page: 2 });
  });

  it("一覧の問い合わせ：選べない年齢・居住地・ページは受け付けない", () => {
    for (const query of [
      { minAge: "17" },
      { maxAge: "100" },
      { minAge: "25.5" },
      { minAge: "abc" },
      { minAge: "40", maxAge: "30" },
      { prefecture: "48" },
      { prefecture: "13 OR 1=1" },
      { page: "-1" },
      { page: "25" },
    ]) {
      expect(discoverQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });

  it("選ぶお相手は ID（UUID）で指定する", () => {
    expect(
      pickRequestSchema.safeParse({ targetId: "d1000000-0000-4000-8000-000000000001" }).success,
    ).toBe(true);
    expect(pickRequestSchema.safeParse({ targetId: "someone" }).success).toBe(false);
  });

  it("写真は、ぼかした写真（data URL）だけを受け付ける（ほかの URL は画面に出さない）", () => {
    expect(isPhotoPreview("data:image/jpeg;base64,AAAA")).toBe(true);
    expect(isPhotoPreview("https://example.com/photo.jpg")).toBe(false);
    expect(isPhotoPreview("javascript:alert(1)")).toBe(false);
    expect(isPhotoPreview(null)).toBe(false);

    const item = {
      userId: "u1",
      displayName: "あおい",
      age: 31,
      prefecture: "東京都",
      intro: "あおいさんは、休日にカフェ巡りを楽しむ人です。",
      interests: [],
      priorities: [],
      marriageIntent: null,
      picked: false,
    };
    const response = {
      state: "ready",
      nextPage: null,
      dailyPicks: 3,
      picksLeft: 3,
      bonusPicks: 0,
      maxBonusPicks: 7,
    };
    expect(
      discoverResponseSchema.safeParse({
        ...response,
        items: [{ ...item, photo: "data:image/jpeg;base64,AAAA" }],
      }).success,
    ).toBe(true);
    expect(
      discoverResponseSchema.safeParse({
        ...response,
        items: [{ ...item, photo: "https://storage.example.com/photos/u1/face.jpg" }],
      }).success,
    ).toBe(false);
  });

  it("大切にしていることと結婚についての考えを表示名にし、知らない値は出さない", () => {
    expect(priorityLabels(["family", "unknown", "work"])).toEqual(["家族", "仕事"]);
    expect(priorityLabels(null)).toEqual([]);
    expect(marriageIntentLabel("within_3_years")).toBe("2〜3年以内に結婚したい");
    expect(marriageIntentLabel("unknown")).toBeNull();
    expect(marriageIntentLabel(null)).toBeNull();
  });

  it("設定で、さがすに出るかを変えられる", () => {
    expect(settingsUpdateRequestSchema.parse({ discoverable: false })).toEqual({
      discoverable: false,
    });
    expect(settingsUpdateRequestSchema.safeParse({}).success).toBe(false);
  });

  it("年齢の選択肢は18〜70歳で、問い合わせで受け付ける範囲に収まる", () => {
    expect(DISCOVER_AGE_CHOICES[0]).toBe(18);
    expect(DISCOVER_AGE_CHOICES.at(-1)).toBe(70);
    expect(DISCOVER_AGE_CHOICES).toHaveLength(53);
    for (const age of DISCOVER_AGE_CHOICES) {
      expect(age).toBeGreaterThanOrEqual(DISCOVER_AGE_RANGE.min);
      expect(age).toBeLessThanOrEqual(DISCOVER_AGE_RANGE.max);
    }
  });

  it("ログインボーナス：たまったか・残り・上限を返す（設計判断 123）", () => {
    expect(
      discoverBonusResponseSchema.parse({ granted: true, bonusPicks: 1, maxBonusPicks: 7 }),
    ).toEqual({ granted: true, bonusPicks: 1, maxBonusPicks: 7 });
    expect(discoverBonusResponseSchema.safeParse({ granted: true }).success).toBe(false);
  });

  it("もっと見る：続きを足すとき、すでに出ている人は2回出さない", () => {
    const a = { userId: "a", n: 1 };
    const b = { userId: "b", n: 2 };
    const c = { userId: "c", n: 3 };
    expect(appendDiscoverItems([a, b], [b, c])).toEqual([a, b, c]);
    expect(appendDiscoverItems([], [a])).toEqual([a]);
    expect(appendDiscoverItems([a], [])).toEqual([a]);
  });
});

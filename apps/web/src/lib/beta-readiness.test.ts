import { describe, expect, it } from "vitest";
import {
  BETA_READINESS,
  femaleNeededFor,
  summarizeReadiness,
  type ReadinessProfile,
} from "./beta-readiness";

let seq = 0;
function person(over: Partial<ReadinessProfile> = {}): ReadinessProfile {
  seq += 1;
  return {
    user_id: `u${seq}`,
    gender: "female",
    prefecture: "13",
    questionnaire_completed_at: "2026-11-27T00:00:00Z",
    age_verified_at: "2026-11-27T00:00:00Z",
    ...over,
  };
}

function many(n: number, over: Partial<ReadinessProfile>): ReadinessProfile[] {
  return Array.from({ length: n }, () => person(over));
}

describe("β版の達成度の集計（設計判断 138・142）", () => {
  it("登録・質問票まで・年齢確認までを、性別ごとに数える（未回答は合計にだけ入る）", () => {
    const summary = summarizeReadiness(
      [
        person({ gender: "female" }),
        person({ gender: "male", age_verified_at: null }),
        person({ gender: null, questionnaire_completed_at: null, age_verified_at: null }),
        person({ gender: "other" }),
      ],
      new Set(),
    );
    expect(summary.counts.registered).toEqual({
      female: 1,
      male: 1,
      other: 1,
      unknown: 1,
      total: 4,
    });
    expect(summary.counts.questionnaire).toEqual({
      female: 1,
      male: 1,
      other: 1,
      unknown: 0,
      total: 3,
    });
    expect(summary.counts.verified).toEqual({ female: 1, male: 0, other: 1, unknown: 0, total: 2 });
  });

  it("審査用・挙動テスト用のアカウントは数えない", () => {
    const review = person({ user_id: "review-1" });
    const summary = summarizeReadiness([review, person()], new Set(["review-1"]));
    expect(summary.counts.registered.total).toBe(1);
  });

  it("地方ごとと都道府県ごとにまとめ、居住地がまだの人は別に数える", () => {
    const summary = summarizeReadiness(
      [
        person({ prefecture: "13" }),
        person({ prefecture: "14", gender: "male" }),
        person({ prefecture: "27" }),
        person({ prefecture: null }),
      ],
      new Set(),
    );
    const kanto = summary.regions.find((r) => r.name === "関東");
    expect(kanto?.counts.verified.total).toBe(2);
    expect(kanto?.prefectures.map((p) => p.name)).toEqual(["東京都", "神奈川県"]);
    expect(summary.regions.find((r) => r.name === "近畿")?.counts.verified.female).toBe(1);
    // 登録がない都道府県は出さない（地方の行は8つとも出す）
    expect(summary.regions).toHaveLength(8);
    expect(summary.regions.find((r) => r.name === "北海道")?.prefectures).toEqual([]);
    expect(summary.noArea.registered.total).toBe(1);
  });

  it("女性があと何人いれば4割になるかを、小数の誤差なしに出す", () => {
    expect(femaleNeededFor(10, 1, 40)).toBe(5); // (1+5)/(10+5) = 40%
    expect(femaleNeededFor(500, 150, 40)).toBe(84); // 83人では 39.97%
    expect(femaleNeededFor(100, 40, 40)).toBe(0);
    expect(femaleNeededFor(0, 0, 40)).toBe(0);
  });

  it("首都圏で200人・女性4割で目安に届く（どちらかが欠けると届かない）", () => {
    const { minimum, femaleSharePercent } = BETA_READINESS;
    expect(minimum).toBe(200);
    // person() の居住地は東京都（首都圏）
    const women = (minimum * femaleSharePercent) / 100;
    const ready = summarizeReadiness(
      [...many(women, { gender: "female" }), ...many(minimum - women, { gender: "male" })],
      new Set(),
    );
    expect(ready).toMatchObject({
      ready: true,
      remainingToMinimum: 0,
      femaleNeeded: 0,
      femaleSharePercent: 40,
    });

    const fewWomen = summarizeReadiness(
      [...many(women - 1, { gender: "female" }), ...many(minimum - women + 1, { gender: "male" })],
      new Set(),
    );
    expect(fewWomen.ready).toBe(false);
    expect(fewWomen.femaleNeeded).toBe(2);

    const fewPeople = summarizeReadiness(many(minimum - 1, { gender: "female" }), new Set());
    expect(fewPeople).toMatchObject({ ready: false, remainingToMinimum: 1 });
  });

  it("首都圏の外の人は、全国の人数には入るが、目安には数えない", () => {
    const { minimum } = BETA_READINESS;
    const osaka = many(minimum, { prefecture: "27", gender: "female" });
    const gunma = many(10, { prefecture: "10", gender: "female" }); // 関東だが1都3県ではない
    const metro = [
      person({ prefecture: "11", gender: "male" }),
      person({ prefecture: "12" }),
      person({ prefecture: "14", gender: "male" }),
    ];
    const summary = summarizeReadiness([...osaka, ...gunma, ...metro], new Set());
    expect(summary.counts.verified.total).toBe(minimum + 13);
    expect(summary.launchArea.verified).toEqual({
      female: 1,
      male: 2,
      other: 0,
      unknown: 0,
      total: 3,
    });
    expect(summary).toMatchObject({
      ready: false,
      remainingToMinimum: minimum - 3,
      femaleSharePercent: 33.3,
    });
  });

  it("年齢確認まで済んだ人がいなければ、女性の割合は出さない", () => {
    const summary = summarizeReadiness([person({ age_verified_at: null })], new Set());
    expect(summary.femaleSharePercent).toBeNull();
  });
});

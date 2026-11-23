import { describe, expect, it } from "vitest";
import { shouldSuggestWiderArea } from "./partner-area-nudge";

const NOW = new Date("2026-12-10T12:00:00Z");
const EIGHT_DAYS_AGO = "2026-12-02T12:00:00Z";
const THREE_DAYS_AGO = "2026-12-07T12:00:00Z";
const KANTO = ["08", "09", "10", "11", "12", "13", "14"];
const NEARBY_TOKYO = ["11", "12", "13", "14", "19"];

const base = {
  now: NOW,
  eligibleSince: [EIGHT_DAYS_AGO, EIGHT_DAYS_AGO],
  aiMatchedAt: [] as string[],
  partnerPrefectures: NEARBY_TOKYO,
  serviceArea: Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, "0")),
};

describe("お相手の地域を広げる案内", () => {
  it("対象になってから7日以上、AIマッチングがなければ出す", () => {
    expect(shouldSuggestWiderArea(base)).toBe(true);
  });

  it("対象になってから7日たっていなければ出さない", () => {
    expect(
      shouldSuggestWiderArea({ ...base, eligibleSince: [EIGHT_DAYS_AGO, THREE_DAYS_AGO] }),
    ).toBe(false);
  });

  it("まだ対象になっていなければ出さない（年齢確認前など）", () => {
    expect(shouldSuggestWiderArea({ ...base, eligibleSince: [EIGHT_DAYS_AGO, null] })).toBe(false);
  });

  it("最近AIマッチングがあれば出さない", () => {
    expect(shouldSuggestWiderArea({ ...base, aiMatchedAt: [EIGHT_DAYS_AGO, THREE_DAYS_AGO] })).toBe(
      false,
    );
  });

  it("最後のAIマッチングから7日以上たてば出す", () => {
    expect(shouldSuggestWiderArea({ ...base, aiMatchedAt: [EIGHT_DAYS_AGO] })).toBe(true);
  });

  it("居住地の設定を最近保存したなら、効果が出るまで出さない", () => {
    expect(shouldSuggestWiderArea({ ...base, partnerAreaSavedAt: THREE_DAYS_AGO })).toBe(false);
    expect(shouldSuggestWiderArea({ ...base, partnerAreaSavedAt: EIGHT_DAYS_AGO })).toBe(true);
  });

  it("提供エリアをすべて選んでいれば、広げようがないので出さない", () => {
    expect(shouldSuggestWiderArea({ ...base, partnerPrefectures: base.serviceArea })).toBe(false);
    expect(shouldSuggestWiderArea({ ...base, partnerPrefectures: KANTO, serviceArea: KANTO })).toBe(
      false,
    );
  });
});

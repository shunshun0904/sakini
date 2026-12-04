import { describe, expect, it } from "vitest";
import { flagRank, jstDayStart } from "./admin-flags";

describe("flagRank", () => {
  it("未対応を先に、その中で18歳未満の疑いを先に、勧誘の前ぶれを後に並べる", () => {
    const flags = [
      { id: "resolved-minor", status: "resolved", category: "minor" as const },
      { id: "open-hint", status: "open", category: "solicitation_sign" as const },
      { id: "open-sexual", status: "open", category: "sexual" as const },
      { id: "open-minor", status: "open", category: "minor" as const },
    ];
    expect([...flags].sort((a, b) => flagRank(a) - flagRank(b)).map((f) => f.id)).toEqual([
      "open-minor",
      "open-sexual",
      "open-hint",
      "resolved-minor",
    ]);
  });
});

describe("jstDayStart", () => {
  it("日本時間の0時を返す（UTC では前の日の15時）", () => {
    expect(jstDayStart(new Date("2026-12-04T01:00:00+09:00"))).toBe("2026-12-03T15:00:00.000Z");
    expect(jstDayStart(new Date("2026-12-04T23:59:00+09:00"))).toBe("2026-12-03T15:00:00.000Z");
  });
});

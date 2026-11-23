import { describe, expect, it } from "vitest";
import { calculateAge, isAdult, parseIsoDate, todayInJapan } from "../src/age";

describe("calculateAge", () => {
  it("誕生日の前日まではその年の年齢に達しない", () => {
    expect(calculateAge("2008-11-24", "2026-11-23")).toBe(17);
    expect(calculateAge("2008-11-23", "2026-11-23")).toBe(18);
  });

  it("2月29日生まれは、うるう年でない年は3月1日に年を取る", () => {
    expect(calculateAge("2008-02-29", "2026-02-28")).toBe(17);
    expect(calculateAge("2008-02-29", "2026-03-01")).toBe(18);
  });

  it("不正な日付は例外", () => {
    expect(() => calculateAge("2008-02-30", "2026-03-01")).toThrow();
  });
});

describe("isAdult", () => {
  it("18歳以上だけを true にする", () => {
    expect(isAdult("2008-11-23", "2026-11-23")).toBe(true);
    expect(isAdult("2008-11-24", "2026-11-23")).toBe(false);
  });
});

describe("parseIsoDate", () => {
  it("実在しない日付は null", () => {
    expect(parseIsoDate("2026-13-01")).toBeNull();
    expect(parseIsoDate("2026-02-29")).toBeNull();
    expect(parseIsoDate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
  });
});

describe("todayInJapan", () => {
  it("UTC の15時以降は日本の翌日になる", () => {
    expect(todayInJapan(new Date("2026-11-23T14:59:59Z"))).toBe("2026-11-23");
    expect(todayInJapan(new Date("2026-11-23T15:00:00Z"))).toBe("2026-11-24");
  });
});

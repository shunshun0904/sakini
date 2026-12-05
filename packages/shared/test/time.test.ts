import { describe, expect, it } from "vitest";
import { formatJstMoment, greetingFor } from "../src/time";

describe("greetingFor", () => {
  it("日本時間の時刻であいさつを変える", () => {
    // 日本時間 = UTC + 9時間
    expect(greetingFor(new Date("2026-11-23T20:00:00Z"))).toBe("おはようございます"); // 5:00
    expect(greetingFor(new Date("2026-11-24T01:59:00Z"))).toBe("おはようございます"); // 10:59
    expect(greetingFor(new Date("2026-11-24T02:00:00Z"))).toBe("こんにちは"); // 11:00
    expect(greetingFor(new Date("2026-11-24T08:59:00Z"))).toBe("こんにちは"); // 17:59
    expect(greetingFor(new Date("2026-11-24T09:00:00Z"))).toBe("こんばんは"); // 18:00
    expect(greetingFor(new Date("2026-11-23T19:59:00Z"))).toBe("こんばんは"); // 4:59
  });
});

describe("formatJstMoment", () => {
  it("日本時間の「12月7日（月）6:00」の形にする", () => {
    expect(formatJstMoment("2026-12-06T21:00:00Z")).toBe("12月7日（月）6:00"); // 日本時間 6:00
    expect(formatJstMoment("2026-12-07T15:05:00Z")).toBe("12月8日（火）0:05"); // 日付をまたぐ
    expect(formatJstMoment("2026-12-31T15:00:00+00:00")).toBe("1月1日（金）0:00"); // 年をまたぐ
  });

  it("読めない値は空の文字列", () => {
    expect(formatJstMoment("not a date")).toBe("");
  });
});

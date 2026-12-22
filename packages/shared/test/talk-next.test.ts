import { describe, expect, it } from "vitest";
import { formatJstAround, talkNextNote } from "../src/index";

/** 日本時間の日時 */
const jst = (value: string) => new Date(`${value}:00+09:00`);

describe("次の発言が届くころ（設計判断 242）", () => {
  it.each([
    ["2026-12-22T12:00", "2026-12-22T20:10", "20時ごろ"],
    ["2026-12-22T12:00", "2026-12-22T20:20", "20時半ごろ"],
    ["2026-12-22T12:00", "2026-12-22T20:50", "21時ごろ"],
    // 日付が変わったあとの深夜は、その日の夜の続き
    ["2026-12-22T22:00", "2026-12-23T00:25", "今夜0時半ごろ"],
    ["2026-12-22T22:00", "2026-12-22T23:50", "今夜0時ごろ"],
    ["2026-12-23T00:05", "2026-12-23T00:50", "1時ごろ"],
    ["2026-12-22T22:00", "2026-12-23T08:00", "明日の8時ごろ"],
    ["2026-12-31T22:00", "2027-01-02T08:00", "1月2日の8時ごろ"],
  ])("いま %s、次が %s なら「%s」", (now, at, expected) => {
    expect(formatJstAround(jst(at), jst(now))).toBe(expected);
  });

  it("30分以内・過ぎたばかりなら「まもなく」", () => {
    const at = "2026-12-22T20:10:00+09:00";
    expect(talkNextNote(at, jst("2026-12-22T19:40"))).toBe("次は、まもなく届きます。");
    expect(talkNextNote(at, jst("2026-12-22T20:11"))).toBe("次は、まもなく届きます。");
    expect(talkNextNote(at, jst("2026-12-22T19:39"))).toBe("次は20時ごろに届きます。");
  });

  it("その日の分が終わっていれば「明日」。日付が変わってから朝までは「今日」", () => {
    expect(talkNextNote(null, jst("2026-12-22T23:30"))).toBe("続きは、明日また届きます。");
    expect(talkNextNote(undefined, jst("2026-12-23T00:30"))).toBe("続きは、今日また届きます。");
    expect(talkNextNote("読めない値", jst("2026-12-23T07:00"))).toBe("続きは、明日また届きます。");
  });
});

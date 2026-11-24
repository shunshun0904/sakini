import { describe, expect, it } from "vitest";
import { greetingFor } from "../src/time";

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

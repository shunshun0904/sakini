import { formatDateTime } from "./format";

describe("formatDateTime", () => {
  it("日本時間で、Web と同じ「2026/01/05 9:05」の形にする", () => {
    expect(formatDateTime("2026-01-05T00:05:00Z")).toBe("2026/01/05 9:05");
    expect(formatDateTime("2026-11-27T12:30:00Z")).toBe("2026/11/27 21:30");
    // 日付をまたぐ
    expect(formatDateTime("2026-12-31T15:00:00Z")).toBe("2027/01/01 0:00");
  });
});

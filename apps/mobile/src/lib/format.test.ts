import {
  chatDateKey,
  formatChatDate,
  formatChatListTime,
  formatDate,
  formatDateTime,
  formatDay,
  formatTime,
} from "./format";

describe("日時の表示（日本時間。Web の Intl の ja-JP と同じ形）", () => {
  it("日時は「2026/01/05 9:05」の形", () => {
    expect(formatDateTime("2026-01-05T00:05:00Z")).toBe("2026/01/05 9:05");
    expect(formatDateTime("2026-11-27T12:30:00Z")).toBe("2026/11/27 21:30");
    // 日付をまたぐ
    expect(formatDateTime("2026-12-31T15:00:00Z")).toBe("2027/01/01 0:00");
  });

  it("日付だけは「2026/01/05」の形（日本時間で日付をまたぐ）", () => {
    expect(formatDate("2026-01-05T00:05:00Z")).toBe("2026/01/05");
    expect(formatDate("2026-12-03T15:30:00Z")).toBe("2026/12/04");
  });

  it("時刻は「09:05」、月日は「1/5」、日付の区切りは「1月5日(月)」", () => {
    expect(formatTime("2026-01-05T00:05:00Z")).toBe("09:05");
    expect(formatTime("2026-11-23T14:30:00Z")).toBe("23:30");
    expect(formatDay("2026-01-05T00:05:00Z")).toBe("1/5");
    expect(formatChatDate("2026-01-05T00:05:00Z")).toBe("1月5日(月)");
    expect(formatChatDate("2026-11-24T03:00:00Z")).toBe("11月24日(火)");
    expect(chatDateKey("2026-11-23T15:30:00Z")).toBe("2026-11-24");
  });

  it("一覧の時刻は、今日なら時刻、昨日なら「昨日」、それより前は月日", () => {
    const now = new Date("2026-11-24T03:00:00Z"); // 日本時間 11/24 12:00
    expect(formatChatListTime("2026-11-24T01:00:00Z", now)).toBe("10:00");
    expect(formatChatListTime("2026-11-23T10:00:00Z", now)).toBe("昨日");
    expect(formatChatListTime("2026-11-21T10:00:00Z", now)).toBe("11/21");
  });
});

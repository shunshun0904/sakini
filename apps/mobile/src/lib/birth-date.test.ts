import { birthYears, dateParts, daysInMonth, toIsoDate, updateDateParts } from "./birth-date";

describe("birth-date", () => {
  it("生まれ年は、18歳になる年から100歳になる年まで（新しい順）", () => {
    const years = birthYears("2026-11-24");
    expect(years[0]).toBe(2008);
    expect(years.at(-1)).toBe(1926);
    expect(years).toHaveLength(83);
  });

  it("月の日数（うるう年の2月、年が未定の2月）", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2025, 2)).toBe(28);
    expect(daysInMonth(null, 2)).toBe(29);
    expect(daysInMonth(2025, 4)).toBe(30);
    expect(daysInMonth(null, null)).toBe(31);
  });

  it("月を変えて、その月にない日になったら、日を選び直してもらう", () => {
    const parts = { year: 2025, month: 1, day: 31 };
    expect(updateDateParts(parts, { month: 2 })).toEqual({ year: 2025, month: 2, day: null });
    expect(updateDateParts(parts, { month: 3 })).toEqual({ year: 2025, month: 3, day: 31 });
    expect(updateDateParts({ year: 2024, month: 2, day: 29 }, { year: 2025 })).toEqual({
      year: 2025,
      month: 2,
      day: null,
    });
  });

  it("年・月・日がそろえば YYYY-MM-DD にする", () => {
    expect(toIsoDate({ year: 1995, month: 4, day: 3 })).toBe("1995-04-03");
    expect(toIsoDate({ year: 1995, month: 4, day: null })).toBeNull();
    expect(toIsoDate(dateParts("1990-12-31"))).toBe("1990-12-31");
    expect(dateParts(null)).toEqual({ year: null, month: null, day: null });
  });
});

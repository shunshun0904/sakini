import { MINIMUM_AGE, parseIsoDate } from "@sakini/shared";

/** 生年月日の年・月・日（まだ選んでいなければ null） */
export type DateParts = { year: number | null; month: number | null; day: number | null };

const EMPTY: DateParts = { year: null, month: null, day: null };

/** 選べる生まれ年（新しい順）。18歳になる年から、100歳になる年まで */
export function birthYears(today: string): number[] {
  const thisYear = Number(today.slice(0, 4));
  return Array.from({ length: 100 - MINIMUM_AGE + 1 }, (_, i) => thisYear - MINIMUM_AGE - i);
}

/** その月の日数（年が決まっていなければ、2月は29日まで選べるようにする） */
export function daysInMonth(year: number | null, month: number | null): number {
  if (!month) return 31;
  return new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate();
}

/** "YYYY-MM-DD" を年・月・日に分ける（なければ空） */
export function dateParts(value: string | null): DateParts {
  const parsed = value ? parseIsoDate(value) : null;
  return parsed ?? EMPTY;
}

/** 年・月・日を変えたあとの値。月や年を変えて、選んでいた日がその月にない日になったら、日を選び直してもらう */
export function updateDateParts(parts: DateParts, change: Partial<DateParts>): DateParts {
  const next = { ...parts, ...change };
  if (next.day !== null && next.day > daysInMonth(next.year, next.month)) next.day = null;
  return next;
}

/** 年・月・日がそろえば "YYYY-MM-DD"。そろっていない・実在しない日なら null */
export function toIsoDate(parts: DateParts): string | null {
  if (parts.year === null || parts.month === null || parts.day === null) return null;
  const iso = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  return parseIsoDate(iso) ? iso : null;
}

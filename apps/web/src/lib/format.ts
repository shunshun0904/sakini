/** 日時の表示（日本時間） */
const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Tokyo",
});

const timeFormat = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Tokyo",
});

const dayFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  timeZone: "Asia/Tokyo",
});

export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}

export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

export function formatDay(iso: string): string {
  return dayFormat.format(new Date(iso));
}

const monthDayFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "long",
  day: "numeric",
  weekday: "short",
  timeZone: "Asia/Tokyo",
});

const jstDateKey = (d: Date) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(d); // YYYY-MM-DD

/** メッセージ一覧の時刻：今日は時刻、昨日は「昨日」、それより前は月日 */
export function formatChatListTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const today = jstDateKey(now);
  const yesterday = jstDateKey(new Date(now.getTime() - 86_400_000));
  const key = jstDateKey(date);
  if (key === today) return formatTime(iso);
  if (key === yesterday) return "昨日";
  return formatDay(iso);
}

/** チャットの日付の区切り（例：11月23日(月)） */
export function formatChatDate(iso: string): string {
  return monthDayFormat.format(new Date(iso));
}

/** 日本時間の日付（YYYY-MM-DD）。チャットの日付の区切りに使う */
export function chatDateKey(iso: string): string {
  return jstDateKey(new Date(iso));
}

const dateOnlyFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium",
  timeZone: "Asia/Tokyo",
});

/** 日付だけ（例：2026/12/24）。有料会員の更新日などに使う */
export function formatDate(iso: string): string {
  return dateOnlyFormat.format(new Date(iso));
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * 日時の表示（日本時間）。Web の formatDateTime（Intl の ja-JP）と同じ「2026/01/05 9:05」の形。
 * 端末によって Intl の対応が違うので、日本時間（夏時間がない）は +9 時間で求める。
 */
export function formatDateTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + JST_OFFSET_MS);
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ${d.getUTCHours()}:${pad(d.getUTCMinutes())}`;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 日本時間に直した日時（UTC の get 系で日本時間の値を読む） */
function jst(value: string | Date): Date {
  return new Date(new Date(value).getTime() + JST_OFFSET_MS);
}

/** 日付だけ（Web の formatDate と同じ「2026/01/05」の形。ブロックした日など） */
export function formatDate(iso: string): string {
  const d = jst(iso);
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`;
}

/** 時刻（Web と同じ「09:05」の形） */
export function formatTime(iso: string): string {
  const d = jst(iso);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 月日（Web と同じ「1/5」の形） */
export function formatDay(iso: string): string {
  const d = jst(iso);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** チャットの日付の区切り（Web と同じ「11月23日(月)」の形） */
export function formatChatDate(iso: string): string {
  const d = jst(iso);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${WEEKDAYS[d.getUTCDay()]})`;
}

/** 日本時間の日付（YYYY-MM-DD）。チャットの日付の区切りに使う */
export function chatDateKey(value: string | Date): string {
  const d = jst(value);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** メッセージ一覧の時刻：今日は時刻、昨日は「昨日」、それより前は月日（Web と同じ） */
export function formatChatListTime(iso: string, now: Date = new Date()): string {
  const key = chatDateKey(iso);
  if (key === chatDateKey(now)) return formatTime(iso);
  if (key === chatDateKey(new Date(now.getTime() - 86_400_000))) return "昨日";
  return formatDay(iso);
}

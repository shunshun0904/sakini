/** 日本時間の時刻に合わせたあいさつ（Web とアプリのホームで使う） */
export function greetingFor(now: Date = new Date()): string {
  const hour = (now.getUTCHours() + 9) % 24;
  if (hour >= 5 && hour < 11) return "おはようございます";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}

const WEEKDAYS = "日月火水木金土";

/**
 * 日時を「12月7日（月）6:00」の形にする（日本時間。日本には夏時間がないので、9時間を足して読む）。
 * いいねを受け付け始める時刻などに使う（ワーカーのメールとプッシュ通知の format_jst と同じ形。設計判断 197）。
 * Intl を使わない（アプリの JavaScript エンジンでも同じ表示にする）。読めなければ空の文字列
 */
export function formatJstMoment(iso: string): string {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return "";
  const at = new Date(time + 9 * 60 * 60 * 1000);
  const minutes = String(at.getUTCMinutes()).padStart(2, "0");
  return `${at.getUTCMonth() + 1}月${at.getUTCDate()}日（${WEEKDAYS[at.getUTCDay()]}）${at.getUTCHours()}:${minutes}`;
}

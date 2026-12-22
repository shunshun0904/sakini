/** 日本時間の時刻に合わせたあいさつ（Web とアプリのホームで使う） */
export function greetingFor(now: Date = new Date()): string {
  const hour = (now.getUTCHours() + 9) % 24;
  if (hour >= 5 && hour < 11) return "おはようございます";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}

const MINUTE = 60 * 1000;
const JST_OFFSET = 9 * 60 * MINUTE;
const DAY = 24 * 60 * MINUTE;

/**
 * これから来る時刻を「20時ごろ」「今夜0時半ごろ」「明日の8時ごろ」の形にする（日本時間。30分ごとに丸める）。
 * 30分以内なら null（「まもなく」と書くため）
 */
export function formatJstAround(at: Date, now: Date = new Date()): string | null {
  if (at.getTime() - now.getTime() <= 30 * MINUTE) return null;
  const rounded = Math.round((at.getTime() + JST_OFFSET) / (30 * MINUTE)) * 30 * MINUTE;
  const jst = new Date(rounded);
  const hour = jst.getUTCHours();
  const clock = `${hour}時${jst.getUTCMinutes() === 30 ? "半" : ""}ごろ`;
  const days = Math.floor(rounded / DAY) - Math.floor((now.getTime() + JST_OFFSET) / DAY);
  if (days <= 0) return clock;
  // 日付が変わったあとの深夜は、その日の夜の続きとして読む
  if (days === 1) return hour < 4 ? `今夜${clock}` : `明日の${clock}`;
  return `${jst.getUTCMonth() + 1}月${jst.getUTCDate()}日の${clock}`;
}

/** 日本時間の時（0〜23） */
export function jstHour(now: Date = new Date()): number {
  return new Date(now.getTime() + JST_OFFSET).getUTCHours();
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

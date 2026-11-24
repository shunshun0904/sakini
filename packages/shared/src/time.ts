/** 日本時間の時刻に合わせたあいさつ（Web とアプリのホームで使う） */
export function greetingFor(now: Date = new Date()): string {
  const hour = (now.getUTCHours() + 9) % 24;
  if (hour >= 5 && hour < 11) return "おはようございます";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}

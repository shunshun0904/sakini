/** 指定の日時から現在までの経過時間（時間、切り捨て） */
export function hoursSince(iso: string, now: Date = new Date()): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 3_600_000);
}

/** 日本時間の時刻に合わせたあいさつ */
export function greetingFor(now: Date = new Date()): string {
  const hour = (now.getUTCHours() + 9) % 24;
  if (hour >= 5 && hour < 11) return "おはようございます";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}

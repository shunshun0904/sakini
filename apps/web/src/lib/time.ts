/** 指定の日時から現在までの経過時間（時間、切り捨て） */
export function hoursSince(iso: string, now: Date = new Date()): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 3_600_000);
}

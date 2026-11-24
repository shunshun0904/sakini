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

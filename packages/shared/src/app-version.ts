/**
 * アプリのバージョンの比較（設計判断 78）。「0.2.0」のような数字の並びを、前から順に比べる。
 * 「-beta」などの後ろの印は見ない。読めない値は 0 とみなす（運営の書き間違いで、全員を止めないよう
 * 最低バージョンの側が読めないときは、案内を出さない）
 */
function parts(version: string): number[] {
  return version
    .trim()
    .split("-")[0]!
    .split(".")
    .map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
}

/** current が minimum より古いとき true（アップデートの案内を出す） */
export function isOlderThan(current: string, minimum: string): boolean {
  const min = parts(minimum);
  if (min.length === 0 || min.some(Number.isNaN)) return false;
  const cur = parts(current).map((n) => (Number.isNaN(n) ? 0 : n));
  for (let i = 0; i < Math.max(cur.length, min.length); i += 1) {
    const a = cur[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

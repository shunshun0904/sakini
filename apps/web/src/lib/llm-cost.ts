/**
 * LLM 費用の目安（米ドル）。管理画面の集計に使う。
 * 料金は Anthropic の公開料金（Claude Haiku 5.5：入力 $0.10 / 出力 $0.50 / 100万トークン、
 * プロンプトが10万トークン以下の場合。キャッシュの読み出しは入力の0.1倍、5分キャッシュの書き込みは1.25倍）。
 * 料金が変わったらここを直す。請求額の正は Anthropic の管理画面。
 */
export type TokenTotals = {
  input_tokens: number;
  output_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
};

const HAIKU_5_5 = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 }; // 100万トークンあたり

export function estimateUsd(t: TokenTotals): number {
  const p = HAIKU_5_5;
  return (
    (t.input_tokens * p.input +
      t.output_tokens * p.output +
      t.cache_write_tokens * p.cacheWrite +
      t.cache_read_tokens * p.cacheRead) /
    1_000_000
  );
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

/**
 * キャッシュから読んだ入力の割合（入力・キャッシュへの書き込み・読み出しの合計のうち）。入力がなければ null。
 * 会話は毎回それまでのやり取りを送り直すので、ここが下がると費用が上がる（指示の書き方を変えたときに確かめる）
 */
export function cacheReadShare(t: TokenTotals): number | null {
  const all = t.input_tokens + t.cache_write_tokens + t.cache_read_tokens;
  return all > 0 ? t.cache_read_tokens / all : null;
}

export type BatchDay = TokenTotals & { run_date: string; done: number; failed: number };

export type CostSummary = {
  usd: number;
  /** トークンを使った会話（完了と失敗。連絡先などで破棄したものは失敗に入る） */
  sessions: number;
  perSessionUsd: number | null;
  cacheReadShare: number | null;
  /** 利用中の人（年齢確認済み）1人あたり。日ごとの数がなければ null */
  perUserUsd: number | null;
};

/**
 * 日次バッチの費用のまとめ（設計判断 98）。activeUsers は日付ごとの利用中の人の数（daily_counts）。
 * 1人あたりは、費用の合計を、記録のある日の利用中の人の平均で割る
 */
export function summarizeCost(
  days: readonly BatchDay[],
  activeUsers: ReadonlyMap<string, number>,
): CostSummary {
  const totals: TokenTotals = {
    input_tokens: 0,
    output_tokens: 0,
    cache_write_tokens: 0,
    cache_read_tokens: 0,
  };
  let sessions = 0;
  for (const day of days) {
    totals.input_tokens += day.input_tokens;
    totals.output_tokens += day.output_tokens;
    totals.cache_write_tokens += day.cache_write_tokens;
    totals.cache_read_tokens += day.cache_read_tokens;
    sessions += day.done + day.failed;
  }
  const usd = estimateUsd(totals);
  const counts = days
    .map((d) => activeUsers.get(d.run_date))
    .filter((n): n is number => typeof n === "number" && n > 0);
  const averageUsers =
    counts.length > 0 ? counts.reduce((sum, n) => sum + n, 0) / counts.length : null;
  return {
    usd,
    sessions,
    perSessionUsd: sessions > 0 ? usd / sessions : null,
    cacheReadShare: cacheReadShare(totals),
    perUserUsd: averageUsers ? usd / averageUsers : null,
  };
}

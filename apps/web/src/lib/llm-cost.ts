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

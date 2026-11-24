import type { Database } from "@sakini/shared";
import { estimateUsd, formatUsd } from "@/lib/llm-cost";

/** DB 関数 admin_metrics の1行（設計書「公開後に追う指標」の分子と分母） */
export type AdminMetricsRow = Database["public"]["Functions"]["admin_metrics"]["Returns"][number];

export type MetricTile = {
  label: string;
  /** 大きく出す値。分母が0のときは「—」 */
  value: string;
  /** 何をどう数えたか（分子と分母） */
  detail: string;
  /** 見る理由（設計書のまま） */
  why: string;
};

const NONE = "—";

function percent(numerator: number, denominator: number): string {
  return denominator > 0 ? `${Math.round((numerator / denominator) * 100)}%` : NONE;
}

/**
 * 設計書の「公開後に追う指標」6つを、運営の画面の「概要」に出す形にする。
 * 期間は直近7日（LLM費用は直近30日）。LLM費用は日次バッチの会話のトークン数から計算した目安。
 */
export function metricTiles(m: AdminMetricsRow): MetricTile[] {
  const usd = estimateUsd({
    input_tokens: m.input_tokens_month,
    output_tokens: m.output_tokens_month,
    cache_write_tokens: m.cache_write_tokens_month,
    cache_read_tokens: m.cache_read_tokens_month,
  });
  return [
    {
      label: "年齢確認完了率",
      value: percent(m.area_verified, m.area_registered),
      detail: `提供エリア内の登録者 ${m.area_registered}人のうち、年齢確認が済んだ ${m.area_verified}人（退会・利用停止を除く）`,
      why: "登録途中の離脱を見つける",
    },
    {
      label: "1人あたり提案数（直近7日）",
      value: m.verified_users > 0 ? `${(m.proposals_week / m.verified_users).toFixed(1)}件` : NONE,
      detail: `届いた提案 ${m.proposals_week}件 ÷ 利用中で年齢確認済みの ${m.verified_users}人`,
      why: "相手候補が足りているかを見る",
    },
    {
      label: "本人承認率（直近7日）",
      value: percent(m.proposals_accepted, m.proposals_decided),
      detail: `回答が決まった提案 ${m.proposals_decided}件のうち「いいね」${m.proposals_accepted}件（回答待ちは除き、期限切れは含める）`,
      why: "提案の質を見る",
    },
    {
      label: "マッチ数（直近7日）",
      value: `${m.matches_week}件`,
      detail: "成立した本マッチングの数",
      why: "サービスの成果を見る",
    },
    {
      label: "往復率（直近7日）",
      value: percent(m.matches_round_trip, m.matches_week),
      detail: `成立した本マッチング ${m.matches_week}件のうち、2人とも3通以上送った ${m.matches_round_trip}件`,
      why: "マッチ後の質を見る",
    },
    {
      label: "1人あたりLLM費用（直近30日）",
      value: m.verified_users > 0 ? formatUsd(usd / m.verified_users) : NONE,
      detail: `日次バッチの会話の費用の目安 ${formatUsd(usd)} ÷ 利用中で年齢確認済みの ${m.verified_users}人`,
      why: "無料運営を続けられるかを見る",
    },
  ];
}

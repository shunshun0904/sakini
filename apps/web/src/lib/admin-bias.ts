import type { SupabaseClient } from "@supabase/supabase-js";
import {
  GENDERS,
  PREFECTURE_REGIONS,
  genderLabel,
  type Database,
  type Gender,
} from "@sakini/shared";

/**
 * 判定と紹介の偏り（設計判断 95）。admin_judgment_bias の行（性別・年代・都道府県の組）を、
 * 性別・年代・地方ごとにまとめ、全体と比べる
 */
export type BiasRow = Database["public"]["Functions"]["admin_judgment_bias"]["Returns"][number];

export type BiasGroup = {
  label: string;
  /** お相手の AI に判定された数 */
  judged: number;
  /** そのうち OK の割合（判定がなければ null） */
  okRate: number | null;
  /** 判定の点数の平均（判定がなければ null） */
  avgScore: number | null;
  /** 利用中の人（年齢確認済み。いまの数） */
  members: number;
  /** 届いた紹介（提案）の数 */
  proposals: number;
  /** 1人あたりの紹介（利用中の人がいなければ null） */
  perMember: number | null;
  /** 全体と比べて、OK の割合の差が大きい（判定が十分にあるときだけ） */
  flagged: boolean;
};

export type BiasTable = { dimension: string; groups: BiasGroup[] };

/** 差を見るのに要る判定の数（少ないと、たまたまの差が大きく見えるため） */
export const BIAS_MIN_JUDGED = 30;
/** OK の割合が全体とこれ以上違えば、目立たせる（0.1 = 10ポイント） */
export const BIAS_FLAG_GAP = 0.1;

const AGE_BANDS = [
  { key: "18-24", label: "18〜24歳" },
  { key: "25-29", label: "25〜29歳" },
  { key: "30-34", label: "30〜34歳" },
  { key: "35-39", label: "35〜39歳" },
  { key: "40-44", label: "40〜44歳" },
  { key: "45+", label: "45歳以上" },
] as const;

/** Data API が1回に返す行の上限（supabase/config.toml の max_rows。本番の API の設定も同じ） */
const PAGE_ROWS = 1000;

/**
 * admin_judgment_bias の行を全部読む。組（性別×年代×都道府県）は最大で千行を超えるが、Data API は
 * DB 関数の結果も1回に1000行で打ち切って知らせないので、並びを決めてページに分けて読む
 */
export async function loadBiasRows(
  admin: SupabaseClient<Database>,
  days: number,
): Promise<BiasRow[]> {
  const rows: BiasRow[] = [];
  for (;;) {
    const { data, error } = await admin
      .rpc("admin_judgment_bias", { p_days: days })
      .order("gender")
      .order("age_band")
      .order("prefecture")
      .range(rows.length, rows.length + PAGE_ROWS - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE_ROWS) return rows;
  }
}

type Totals = Pick<BiasRow, "judged" | "judged_ok" | "score_sum" | "members" | "proposals">;

function emptyTotals(): Totals {
  return { judged: 0, judged_ok: 0, score_sum: 0, members: 0, proposals: 0 };
}

function add(into: Totals, row: Totals): void {
  into.judged += row.judged;
  into.judged_ok += row.judged_ok;
  into.score_sum += Number(row.score_sum);
  into.members += row.members;
  into.proposals += row.proposals;
}

function toGroup(label: string, t: Totals, overallOkRate: number | null): BiasGroup {
  const okRate = t.judged > 0 ? t.judged_ok / t.judged : null;
  return {
    label,
    judged: t.judged,
    okRate,
    avgScore: t.judged > 0 ? t.score_sum / t.judged : null,
    members: t.members,
    proposals: t.proposals,
    perMember: t.members > 0 ? t.proposals / t.members : null,
    flagged:
      t.judged >= BIAS_MIN_JUDGED &&
      okRate !== null &&
      overallOkRate !== null &&
      Math.abs(okRate - overallOkRate) >= BIAS_FLAG_GAP,
  };
}

/** 決まった順の組と「未設定」でまとめる（行のない組も 0 件で出す。未設定は行があるときだけ） */
function rollUp(
  rows: readonly BiasRow[],
  keyOf: (row: BiasRow) => string,
  order: readonly { key: string; label: string }[],
  overallOkRate: number | null,
): BiasGroup[] {
  const totals = new Map<string, Totals>();
  for (const row of rows) {
    const known = order.some((o) => o.key === keyOf(row));
    const key = known ? keyOf(row) : "unknown";
    const t = totals.get(key) ?? emptyTotals();
    add(t, row);
    totals.set(key, t);
  }
  const groups = order.map((o) =>
    toGroup(o.label, totals.get(o.key) ?? emptyTotals(), overallOkRate),
  );
  const unknown = totals.get("unknown");
  if (unknown) groups.push(toGroup("未設定", unknown, overallOkRate));
  return groups;
}

export function biasTables(rows: readonly BiasRow[]): { overall: BiasGroup; tables: BiasTable[] } {
  const total = emptyTotals();
  for (const row of rows) add(total, row);
  const overall = toGroup("全体", total, null);
  const overallOkRate = overall.okRate;

  const regionOf = (prefecture: string) =>
    PREFECTURE_REGIONS.find((r) => (r.codes as readonly string[]).includes(prefecture))?.id ??
    "unknown";

  return {
    overall,
    tables: [
      {
        dimension: "性別",
        groups: rollUp(
          rows,
          (r) => r.gender,
          GENDERS.map((g) => ({ key: g.value, label: genderLabel(g.value as Gender) })),
          overallOkRate,
        ),
      },
      { dimension: "年代", groups: rollUp(rows, (r) => r.age_band, AGE_BANDS, overallOkRate) },
      {
        dimension: "地方",
        groups: rollUp(
          rows,
          (r) => regionOf(r.prefecture),
          PREFECTURE_REGIONS.map((r) => ({ key: r.id, label: r.name })),
          overallOkRate,
        ),
      },
    ],
  };
}

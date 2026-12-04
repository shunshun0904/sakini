/**
 * 運営の画面「AIのモテと本人のモテ」（/admin/ai-popularity。設計判断 193）。
 * DB の admin_ai_popularity が数えた利用者ごとの数から、2つの軸の割合・平均・差の大きい人を計算する。
 *   ・AIのモテ：AI と話した人のうち、「楽しかった」を押した人の割合（話した人が MIN_TALKERS 人以上の人だけ）
 *   ・本人のモテ：届いた提案で返事が済んだうち、「いいね」された割合（MIN_DECIDED 件以上の人だけ）
 *   ・差：（AIのモテ − その平均）−（本人のモテ − その平均）。平均は、両方の軸を出せる人の割合の平均（1人1票）。
 *     差が GAP_THRESHOLD 以上なら「AIのほうが高い」（AIの盛りすぎの疑い）、−GAP_THRESHOLD 以下なら
 *     「本人のほうが高い」（AIが本人の良さを出せていない）
 * この画面は運営だけが見る。本人には、AI と話した人数（前向きな数）だけを出す（オーナーの判断。2026-12-04）
 */

export const POPULARITY_PERIODS = [30, 90, 180] as const;
export type PopularityPeriod = (typeof POPULARITY_PERIODS)[number];
export const DEFAULT_POPULARITY_PERIOD: PopularityPeriod = 90;

/** AIのモテを出すのに要る、AI と話した人の数 */
export const MIN_TALKERS = 3;
/** 本人のモテを出すのに要る、返事が済んだ届いた提案の数 */
export const MIN_DECIDED = 5;
/** 差の大きい人とみなす差（割合の差。0.2 = 20ポイント） */
export const GAP_THRESHOLD = 0.2;
/** 差の大きい人の表に出す人数（向きごと） */
export const GAP_LIST_LIMIT = 20;

/** admin_ai_popularity の1行（表示名は未設定なら null、likeness_avg は本人らしさを付けていなければ null） */
export type PopularityRow = {
  user_id: string;
  display_name: string | null;
  ai_talkers: number;
  ai_enjoyed: number;
  ai_decided: number;
  ai_liked: number;
  received_decided: number;
  received_liked: number;
  picked: number;
  matches: number;
  matches_continued: number;
  likeness_avg: number | null;
};

/** 差の向き：AIのほうが高い・差が小さい・本人のほうが高い */
export type GapSide = "ai" | "even" | "person";

export type PopularityPoint = {
  row: PopularityRow;
  /** AIのモテ（0〜1） */
  ai: number;
  /** 本人のモテ（0〜1） */
  person: number;
  /** 平均からの差の差（AI − 本人） */
  gap: number;
  side: GapSide;
};

export type PopularitySummary = {
  /** どちらかの軸に1件以上ある人（admin_ai_popularity の行の数） */
  people: number;
  /** 両方の軸を出せる人（散布図の点） */
  points: PopularityPoint[];
  /** AIのモテだけ出せる人・本人のモテだけ出せる人の数 */
  aiOnly: number;
  personOnly: number;
  aiMean: number | null;
  personMean: number | null;
  /** 差の大きい人（多い順に GAP_LIST_LIMIT 人まで）と、その向きの人数 */
  aiHigher: PopularityPoint[];
  personHigher: PopularityPoint[];
  aiHigherCount: number;
  personHigherCount: number;
};

/** URL の days（30・90・180）を読む。それ以外は既定の90日 */
export function parsePopularityPeriod(value: unknown): PopularityPeriod {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  return POPULARITY_PERIODS.find((p) => p === n) ?? DEFAULT_POPULARITY_PERIOD;
}

/** AIのモテ（話した人が足りなければ null） */
export function aiPopularity(row: PopularityRow): number | null {
  return row.ai_talkers >= MIN_TALKERS ? row.ai_enjoyed / row.ai_talkers : null;
}

/** 本人のモテ（返事が済んだ提案が足りなければ null） */
export function personPopularity(row: PopularityRow): number | null {
  return row.received_decided >= MIN_DECIDED ? row.received_liked / row.received_decided : null;
}

export function gapSide(gap: number): GapSide {
  // 割り算の端数で 0.2 ちょうどが 0.19999… にならないよう、小数6桁で比べる
  const rounded = Math.round(gap * 1e6) / 1e6;
  if (rounded >= GAP_THRESHOLD) return "ai";
  if (rounded <= -GAP_THRESHOLD) return "person";
  return "even";
}

function mean(values: number[]): number | null {
  return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

export function summarizePopularity(rows: PopularityRow[]): PopularitySummary {
  const both: { row: PopularityRow; ai: number; person: number }[] = [];
  let aiOnly = 0;
  let personOnly = 0;
  for (const row of rows) {
    const ai = aiPopularity(row);
    const person = personPopularity(row);
    if (ai !== null && person !== null) both.push({ row, ai, person });
    else if (ai !== null) aiOnly += 1;
    else if (person !== null) personOnly += 1;
  }

  const aiMean = mean(both.map((b) => b.ai));
  const personMean = mean(both.map((b) => b.person));
  const points: PopularityPoint[] = both.map((b) => {
    const gap = b.ai - (aiMean ?? 0) - (b.person - (personMean ?? 0));
    return { ...b, gap, side: gapSide(gap) };
  });

  // 差の大きい順。同じ差なら、話した人・返事の多い（確かな）人を先に、最後は ID で決める
  const byWeight = (a: PopularityPoint, b: PopularityPoint) =>
    b.row.ai_talkers + b.row.received_decided - (a.row.ai_talkers + a.row.received_decided) ||
    a.row.user_id.localeCompare(b.row.user_id);
  const aiHigher = points
    .filter((p) => p.side === "ai")
    .sort((a, b) => b.gap - a.gap || byWeight(a, b));
  const personHigher = points
    .filter((p) => p.side === "person")
    .sort((a, b) => a.gap - b.gap || byWeight(a, b));

  return {
    people: rows.length,
    points,
    aiOnly,
    personOnly,
    aiMean,
    personMean,
    aiHigher: aiHigher.slice(0, GAP_LIST_LIMIT),
    personHigher: personHigher.slice(0, GAP_LIST_LIMIT),
    aiHigherCount: aiHigher.length,
    personHigherCount: personHigher.length,
  };
}

/** 0〜1 を「42%」にする（null は「－」） */
export function formatRate(value: number | null): string {
  return value === null ? "－" : `${Math.round(value * 100)}%`;
}

/** 差を「+25」「−8」のポイントにする（割合の差 × 100） */
export function formatGap(gap: number): string {
  const points = Math.round(gap * 100);
  if (points === 0) return "0";
  return points > 0 ? `+${points}` : `−${Math.abs(points)}`;
}

export const GAP_SIDE_LABELS: Record<GapSide, string> = {
  ai: "AIのほうが高い",
  even: "差が小さい",
  person: "本人のほうが高い",
};

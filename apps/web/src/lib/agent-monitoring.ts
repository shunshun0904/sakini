import { z } from "zod";

/**
 * 運営の画面「AIの様子」（/admin/agents）。ワーカーの内部API（/internal/monitoring/agents）が
 * 直近の会話から数えた結果を受け取り、形を確かめてから表示する。数え方はワーカーの
 * style_metrics.py（評価セットと同じ）にあり、ここでは表示だけを決める。
 */

export const MONITORING_PERIODS = [7, 14, 30] as const;
export type MonitoringPeriod = (typeof MONITORING_PERIODS)[number];
export const DEFAULT_MONITORING_PERIOD: MonitoringPeriod = 14;

/** URL の days（7・14・30）を読む。それ以外は既定の14日 */
export function parsePeriod(value: unknown): MonitoringPeriod {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  return MONITORING_PERIODS.find((p) => p === n) ?? DEFAULT_MONITORING_PERIOD;
}

/** 単位の付け方はワーカーの format_value と同じ（空は割合、字は整数、ほかは小数1桁） */
export function formatMeasure(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined) return "－";
  if (unit === "") return `${Math.round(value * 100)}%`;
  if (unit === "字") return `${Math.round(value)}${unit}`;
  return `${value.toFixed(1)}${unit}`;
}

/** part / whole を「42%」の形にする（whole が 0 なら「－」） */
export function formatShare(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "－";
}

const count = z.number().int().nonnegative();
const nullableNumber = z.number().nullable();

const adherenceRowSchema = z.object({
  question: z.string(),
  key: z.string(),
  value: z.string(),
  title: z.string(),
  valueLabel: z.string(),
  unit: z.string(),
  people: count,
  speakers: count,
  mean: nullableNumber,
  low: nullableNumber,
  high: nullableNumber,
  guide: z.string().nullable(),
  within: count,
  judged: count,
});

const contrastRowSchema = z.object({
  question: z.string(),
  title: z.string(),
  firstLabel: z.string(),
  secondLabel: z.string(),
  unit: z.string(),
  pairs: count,
  firstMean: nullableNumber,
  secondMean: nullableNumber,
  expected: count,
});

export const agentMonitoringSchema = z.object({
  days: z.number().int(),
  from: z.string(),
  to: z.string(),
  sessions: z.object({
    total: count,
    done: count,
    discarded: count,
    failed: count,
    waiting: count,
    proposalPairs: count,
    capped: z.boolean(),
    limit: count,
  }),
  judgments: z.object({
    count,
    ok: count,
    mean: nullableNumber,
    histogram: z.array(z.object({ from: z.number(), to: z.number(), count })),
    bothOk: count,
    sessions: count,
  }),
  likeness: z.object({
    count,
    mean: nullableNumber,
    distribution: z.array(z.object({ rating: z.number().int(), count })),
    bySetting: z.array(
      z.object({
        question: z.string(),
        title: z.string(),
        value: z.string(),
        label: z.string(),
        count,
        mean: z.number(),
      }),
    ),
  }),
  style: z.object({
    speakers: count,
    people: count,
    adherence: z.array(adherenceRowSchema),
    contrasts: z.array(contrastRowSchema),
    commonPhrases: z.object({
      people: count,
      floor: count,
      kinds: count,
      messageShare: z.number(),
      top: z.array(z.object({ phrase: z.string(), people: count })),
    }),
    ownInterests: z.object({ eligible: count, mentioned: count, meanShare: z.number() }),
    addedTraits: z.object({
      written: count,
      withAdded: count,
      wordCount: count,
      top: z.array(z.object({ word: z.string(), count })),
    }),
  }),
  outliers: z.array(
    z.object({
      kind: z.string(),
      label: z.string(),
      count,
      items: z.array(
        z.object({
          sessionId: z.string(),
          runDate: z.string().nullable(),
          side: z.enum(["a", "b"]),
          userId: z.string(),
          value: z.number(),
          unit: z.string(),
        }),
      ),
    }),
  ),
});

export type AgentMonitoring = z.infer<typeof agentMonitoringSchema>;

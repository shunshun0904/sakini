import { describe, expect, it } from "vitest";
import { agentMonitoringSchema, formatMeasure, formatShare, parsePeriod } from "./agent-monitoring";

describe("AIの様子：期間", () => {
  it("7・14・30日だけを受け付け、それ以外は14日にする", () => {
    expect(parsePeriod("7")).toBe(7);
    expect(parsePeriod("30")).toBe(30);
    expect(parsePeriod("10")).toBe(14);
    expect(parsePeriod("7.5")).toBe(14);
    expect(parsePeriod(undefined)).toBe(14);
    expect(parsePeriod(["7"])).toBe(14);
  });
});

describe("AIの様子：数の見せ方", () => {
  it("単位が空なら割合、字は整数、ほかは小数1桁", () => {
    expect(formatMeasure(0.456, "")).toBe("46%");
    expect(formatMeasure(131.4, "字")).toBe("131字");
    expect(formatMeasure(3.66, "文")).toBe("3.7文");
    expect(formatMeasure(null, "個")).toBe("－");
  });

  it("割合は、分母が0なら「－」", () => {
    expect(formatShare(17, 24)).toBe("71%");
    expect(formatShare(0, 0)).toBe("－");
  });
});

describe("AIの様子：ワーカーの集計の形", () => {
  const empty = {
    days: 7,
    from: "2026-11-18",
    to: "2026-11-24",
    sessions: {
      total: 0,
      done: 0,
      discarded: 0,
      failed: 0,
      waiting: 0,
      proposalPairs: 0,
      capped: false,
      limit: 2000,
    },
    judgments: { count: 0, ok: 0, mean: null, histogram: [], bothOk: 0, sessions: 0 },
    likeness: { count: 0, mean: null, distribution: [], bySetting: [] },
    style: {
      speakers: 0,
      people: 0,
      adherence: [],
      contrasts: [],
      commonPhrases: { people: 0, floor: 3, kinds: 0, messageShare: 0, top: [] },
      ownInterests: { eligible: 0, mentioned: 0, meanShare: 0 },
      addedTraits: { written: 0, withAdded: 0, wordCount: 24, top: [] },
    },
    outliers: [],
  };

  it("会話がない期間の集計も受け取れる", () => {
    expect(agentMonitoringSchema.parse(empty).days).toBe(7);
  });

  it("形が違う集計は受け取らない", () => {
    expect(agentMonitoringSchema.safeParse({ ...empty, sessions: {} }).success).toBe(false);
  });
});

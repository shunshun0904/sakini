import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type AgentMonitoring, agentMonitoringSchema } from "@/lib/agent-monitoring";
import { AgentReport } from "./report";

// Next.js のルーターなしで描くため、リンクはただの a にする
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

const sample: AgentMonitoring = agentMonitoringSchema.parse({
  days: 14,
  from: "2026-11-11",
  to: "2026-11-24",
  sessions: {
    total: 30,
    done: 24,
    discarded: 1,
    failed: 2,
    waiting: 3,
    proposalPairs: 8,
    capped: true,
    limit: 2000,
  },
  judgments: {
    count: 48,
    ok: 30,
    mean: 0.612,
    histogram: Array.from({ length: 10 }, (_, i) => ({
      from: i / 10,
      to: (i + 1) / 10,
      count: i === 7 ? 20 : 3,
    })),
    bothOk: 8,
    sessions: 24,
  },
  likeness: {
    count: 10,
    mean: 3.4,
    distribution: [1, 2, 3, 4, 5].map((rating) => ({ rating, count: rating })),
    bySetting: [
      {
        question: "tone",
        title: "口調",
        value: "casual",
        label: "くだけた口調",
        count: 4,
        mean: 2.5,
      },
    ],
  },
  style: {
    speakers: 48,
    people: 20,
    adherence: [
      {
        question: "tone",
        key: "polite_share",
        value: "casual",
        title: "口調（言い切る文のうち、です・ますの割合）",
        valueLabel: "くだけた口調",
        unit: "",
        people: 5,
        speakers: 12,
        mean: 0.46,
        low: 0,
        high: 1,
        guide: "20%以下",
        within: 6,
        judged: 12,
      },
    ],
    contrasts: [
      {
        question: "tone",
        title: "口調",
        firstLabel: "丁寧語",
        secondLabel: "くだけた口調",
        unit: "",
        pairs: 0,
        firstMean: null,
        secondMean: null,
        expected: 0,
      },
    ],
    commonPhrases: {
      people: 20,
      floor: 5,
      kinds: 1,
      messageShare: 0.41,
      top: [{ phrase: "はじめまして", people: 14 }],
    },
    ownInterests: { eligible: 30, mentioned: 20, meanShare: 0.57 },
    addedTraits: { written: 20, withAdded: 3, wordCount: 24, top: [{ word: "落ち着", count: 2 }] },
  },
  outliers: [
    {
      kind: "casual_but_polite",
      label: "くだけた口調の設定なのに、です・ますが半分以上",
      count: 21,
      items: [
        {
          sessionId: "s1",
          runDate: "2026-11-24",
          side: "a",
          userId: "u1",
          value: 0.95,
          unit: "",
        },
      ],
    },
    {
      kind: "no_emoji_but_used",
      label: "絵文字を使わない設定なのに使っている",
      count: 0,
      items: [],
    },
  ],
});

describe("AIの様子の表示", () => {
  const html = renderToStaticMarkup(
    createElement(AgentReport, { report: sample, names: new Map([["u1", "ゆうた"]]) }),
  );

  it("会話と判定、本人らしさ、話し方の集計を出す", () => {
    expect(html).toContain("新しい 2,000 件だけを集計しました");
    expect(html).toContain("完了の33%");
    expect(html).toContain("8/24");
    expect(html).toContain('平均 <span class="font-bold">3.4</span> / 5');
    expect(html).toContain("口調：くだけた口調　平均 2.5（4件）");
    expect(html).toContain("平均 46%");
    expect(html).toContain("目安に入った 50%");
    expect(html).toContain("この組み合わせの会話はありません");
    expect(html).toContain("「はじめまして」 14人");
    expect(html).toContain("落ち着（2）");
  });

  it("設定とずれた AI は、会話の画面へのリンクと値を出す", () => {
    expect(html).toContain('href="/admin/sessions/s1"');
    expect(html).toContain("2026-11-24 ゆうたさんの AI");
    expect(html).toContain("（95%）");
    expect(html).toContain("ほか 20件");
    expect(html).toContain("絵文字を使わない設定なのに使っている");
  });
});

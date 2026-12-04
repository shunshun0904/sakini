import { describe, expect, it } from "vitest";
import {
  AI_REPORT_CATEGORIES,
  AI_REPORT_EXCERPT_MAX,
  REPORT_CATEGORIES,
  aiChatReportExcerpt,
  aiReportRequestSchema,
  conversationExcerpt,
  isUrgentReport,
  previewExcerpt,
  reportCategoryShortLabel,
  reportRequestSchema,
  truncateAiReportExcerpt,
} from "../src";

const reportedId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";

describe("通報の種類", () => {
  it("種類は6つで、急いで確かめるのは18歳未満の疑いだけ", () => {
    expect(REPORT_CATEGORIES.map((c) => c.value)).toEqual([
      "minor",
      "scam",
      "married",
      "impersonation",
      "harassment",
      "other",
    ]);
    expect(REPORT_CATEGORIES.filter((c) => isUrgentReport(c.value)).map((c) => c.value)).toEqual([
      "minor",
    ]);
    expect(reportCategoryShortLabel("minor")).toBe("18歳未満の疑い");
  });

  it("通報は種類が必要。くわしい内容は任意だが、「その他」のときは必須", () => {
    const parse = (body: object) =>
      reportRequestSchema.safeParse({ reportedId, block: true, ...body });
    expect(parse({ category: "minor" }).success).toBe(true);
    expect(parse({ category: "scam", reason: "  投資の話  " }).data?.reason).toBe("投資の話");
    expect(parse({ reason: "失礼な発言" }).success).toBe(false);
    expect(parse({ category: "unknown" }).success).toBe(false);
    expect(parse({ category: "other" }).success).toBe(false);
    expect(parse({ category: "other", reason: "   " }).success).toBe(false);
    expect(parse({ category: "other", reason: "失礼な発言" }).success).toBe(true);
    expect(parse({ category: "harassment", reason: "あ".repeat(2001) }).success).toBe(false);
    expect(
      reportRequestSchema.safeParse({ reportedId: "x", category: "minor", block: false }).success,
    ).toBe(false);
  });
});

describe("AI が作った内容の報告", () => {
  it("理由の選択肢は6つ", () => {
    expect(AI_REPORT_CATEGORIES).toHaveLength(6);
  });

  it("会話は「1. [A] …」の形にし、上限を超える分は切る", () => {
    expect(
      conversationExcerpt([
        { turn: 0, speaker: "a", content: "はじめまして" },
        { turn: 1, speaker: "b", content: "よろしくお願いします" },
      ]),
    ).toBe("1. [A] はじめまして\n2. [B] よろしくお願いします");
    const long = conversationExcerpt([{ turn: 0, speaker: "a", content: "あ".repeat(5000) }]);
    expect(long).toHaveLength(AI_REPORT_EXCERPT_MAX);
  });

  it("長い自己紹介などは、上限までに切って送る", () => {
    expect(truncateAiReportExcerpt("自己紹介")).toBe("自己紹介");
    expect(truncateAiReportExcerpt("あ".repeat(4500))).toHaveLength(AI_REPORT_EXCERPT_MAX);
  });

  it("サンプル会話は話し手を書き、判定の理由も残す", () => {
    expect(
      previewExcerpt(
        [
          { speaker: "a", content: "こんにちは" },
          { speaker: "b", content: "はじめまして" },
        ],
        ["休日の過ごし方が近い"],
      ),
    ).toBe(
      "あなたのAI：こんにちは\nテスト相手のAI：はじめまして\n判定の理由：休日の過ごし方が近い",
    );
  });

  it("どの内容かで送るものが変わる（会話は会話の ID だけ、そのほかは画面に出ていた内容）", () => {
    const parse = (body: object) =>
      aiReportRequestSchema.safeParse({ category: "offensive", ...body });
    expect(parse({ source: "conversation", sessionId }).success).toBe(true);
    expect(parse({ source: "conversation", sessionId, turn: -1 }).success).toBe(false);
    expect(parse({ source: "profile", sessionId }).success).toBe(false);
    expect(parse({ source: "profile", sessionId, excerpt: "自己紹介" }).success).toBe(true);
    expect(parse({ source: "preview", excerpt: "  " }).success).toBe(false);
    expect(parse({ source: "persona", excerpt: "設定", detail: "あ".repeat(1001) }).success).toBe(
      false,
    );
    expect(parse({ source: "persona", excerpt: "設定", category: "unknown" }).success).toBe(false);
    expect(parse({ source: "unknown", excerpt: "設定" }).success).toBe(false);
    // AIとの会話（設計判断 190）は、どの返事か（質問の番号）だけを送る
    expect(parse({ source: "ai_chat", turnId: 12 }).success).toBe(true);
    expect(parse({ source: "ai_chat", turnId: 0 }).success).toBe(false);
    expect(parse({ source: "ai_chat", turnId: 1.5 }).success).toBe(false);
    expect(parse({ source: "ai_chat" }).success).toBe(false);
  });

  it("AIとの会話は、人の質問と AI の返事を残す（上限を超える分は切る）", () => {
    expect(aiChatReportExcerpt({ question: "休日は？", answer: "山歩きです。" })).toBe(
      "質問：休日は？\nAIの返事：山歩きです。",
    );
    expect(
      aiChatReportExcerpt({ question: "あ".repeat(300), answer: "い".repeat(5000) }),
    ).toHaveLength(AI_REPORT_EXCERPT_MAX);
  });
});

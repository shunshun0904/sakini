import { describe, expect, it } from "vitest";
import {
  AI_CHAT_ERROR_TEXT,
  AI_CHAT_QUESTION_MAX,
  adminAiChatFlagResolveRequestSchema,
  adminAiChatSettingsRequestSchema,
  aiChatEnjoyedRequestSchema,
  aiChatLimitText,
  aiChatQuestionRequestSchema,
  aiChatResponseSchema,
  aiChatTurnsLeft,
  settingsUpdateRequestSchema,
} from "../src";

describe("AIとの会話（設計判断 190）", () => {
  it("質問は前後の空白を除いて1〜300文字", () => {
    expect(aiChatQuestionRequestSchema.parse({ question: "  休日は何をしていますか？\n" })).toEqual(
      { question: "休日は何をしていますか？" },
    );
    expect(aiChatQuestionRequestSchema.safeParse({ question: " 　\n" }).success).toBe(false);
    expect(
      aiChatQuestionRequestSchema.safeParse({ question: "あ".repeat(AI_CHAT_QUESTION_MAX) })
        .success,
    ).toBe(true);
    const tooLong = aiChatQuestionRequestSchema.safeParse({
      question: "あ".repeat(AI_CHAT_QUESTION_MAX + 1),
    });
    expect(tooLong.success).toBe(false);
    expect(tooLong.error?.issues[0]?.message).toBe(AI_CHAT_ERROR_TEXT.questionLength);
    expect(aiChatQuestionRequestSchema.safeParse({}).success).toBe(false);
  });

  it("「楽しかった」は true か false", () => {
    expect(aiChatEnjoyedRequestSchema.safeParse({ enjoyed: true }).success).toBe(true);
    expect(aiChatEnjoyedRequestSchema.safeParse({ enjoyed: "yes" }).success).toBe(false);
  });

  it("会話の返事を読める（返事を作っている間の質問は answer が null）", () => {
    const parsed = aiChatResponseSchema.parse({
      talk: {
        enabled: true,
        available: true,
        enjoyed: false,
        turns: [
          {
            id: 1,
            question: "休日は？",
            answer: "カフェ巡りが好きです。",
            createdAt: "2026-12-04T10:00:00+09:00",
            answeredAt: "2026-12-04T10:00:03+09:00",
          },
          {
            id: 2,
            question: "好きな食べ物は？",
            answer: null,
            createdAt: "2026-12-04T10:01:00+09:00",
            answeredAt: null,
          },
        ],
        usage: { turnsToday: 2, turnsPerDay: 10, peopleToday: 1, peoplePerDay: 3 },
      },
      received: [],
    });
    expect(parsed.talk.turns[1]?.answer).toBeNull();
  });

  it("今日あと何回話せるか（今日はじめてのお相手は、話せる人数も見る）", () => {
    expect(
      aiChatTurnsLeft({ turnsToday: 0, turnsPerDay: 10, peopleToday: 0, peoplePerDay: 3 }),
    ).toBe(10);
    expect(
      aiChatTurnsLeft({ turnsToday: 4, turnsPerDay: 10, peopleToday: 3, peoplePerDay: 3 }),
    ).toBe(6);
    expect(
      aiChatTurnsLeft({ turnsToday: 0, turnsPerDay: 10, peopleToday: 3, peoplePerDay: 3 }),
    ).toBe(0);
    expect(
      aiChatTurnsLeft({ turnsToday: 10, turnsPerDay: 10, peopleToday: 1, peoplePerDay: 3 }),
    ).toBe(0);
    // 運営が上限を下げたあとでも、負にならない
    expect(
      aiChatTurnsLeft({ turnsToday: 8, turnsPerDay: 5, peopleToday: 1, peoplePerDay: 3 }),
    ).toBe(0);
  });

  it("今日はもう話せないときは、回数と人数のどちらの上限かを伝える", () => {
    expect(
      aiChatLimitText({ turnsToday: 3, turnsPerDay: 10, peopleToday: 3, peoplePerDay: 3 }),
    ).toBeNull();
    expect(
      aiChatLimitText({ turnsToday: 10, turnsPerDay: 10, peopleToday: 3, peoplePerDay: 3 }),
    ).toBe(AI_CHAT_ERROR_TEXT.turnsLimited);
    expect(
      aiChatLimitText({ turnsToday: 0, turnsPerDay: 10, peopleToday: 3, peoplePerDay: 3 }),
    ).toBe(AI_CHAT_ERROR_TEXT.peopleLimited);
  });

  it("運営は、使えるようにするかを切り替え、確かめる質問に対応する（問題なしでは利用停止にできない）", () => {
    expect(adminAiChatSettingsRequestSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(adminAiChatSettingsRequestSchema.safeParse({ enabled: "true" }).success).toBe(false);
    expect(
      adminAiChatFlagResolveRequestSchema.safeParse({ decision: "resolved", suspendUser: true })
        .success,
    ).toBe(true);
    expect(
      adminAiChatFlagResolveRequestSchema.safeParse({ decision: "dismissed", suspendUser: true })
        .success,
    ).toBe(false);
  });

  it("設定で、提案のお相手が自分の AI と話せるかを変えられる", () => {
    expect(settingsUpdateRequestSchema.safeParse({ aiChatOpen: false }).success).toBe(true);
    expect(settingsUpdateRequestSchema.safeParse({}).success).toBe(false);
  });
});

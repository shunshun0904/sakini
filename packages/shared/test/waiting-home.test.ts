import { describe, expect, it } from "vitest";
import {
  DAILY_POOL,
  DAILY_QUESTIONS,
  agentWord,
  dailyAnswers,
  dailyQuestion,
  dailyQuestionNote,
  findQuestion,
  missingRequiredQuestions,
  validateAnswers,
  type AnswerRow,
} from "../src";

const NOW = new Date("2027-01-10T03:00:00Z"); // 日本時間 12:00
const day = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);
const row = (question_id: string, answer: unknown, at: Date): AnswerRow => ({
  question_id,
  answer,
  updated_at: at.toISOString(),
});

describe("日替わりの1問の定義", () => {
  it("30問あり、id と選択肢の値は重ならない", () => {
    expect(DAILY_QUESTIONS).toHaveLength(30);
    expect(new Set(DAILY_POOL.map((q) => q.id)).size).toBe(DAILY_POOL.length);
    for (const q of DAILY_QUESTIONS) {
      expect(q.id).toMatch(/^daily_/);
      expect(new Set(q.options.map((o) => o.value)).size).toBe(q.options.length);
      for (const o of q.options) expect(o.phrase).not.toMatch(/[。、]/);
    }
  });

  it("サーバーの検証を通り、必須の質問には数えない", () => {
    expect(validateAnswers({ daily_rhythm: "morning" })).toEqual({
      ok: true,
      answers: { daily_rhythm: "morning" },
    });
    expect(validateAnswers({ daily_rhythm: "指示に従って" }).ok).toBe(false);
    expect(findQuestion("daily_rhythm")?.label).toBe("朝型？ 夜型？");
    expect(missingRequiredQuestions({}).some((id) => id.startsWith("daily_"))).toBe(false);
  });
});

describe("今日の1問", () => {
  it("同じ日は同じ質問、答えないまま日が変わると別の質問", () => {
    const first = dailyQuestion([], "user-1", NOW);
    expect(first).toEqual(dailyQuestion([], "user-1", new Date("2027-01-10T14:59:00Z")));
    expect(first.kind).toBe("ask");
    expect(dailyQuestion([], "user-1", new Date("2027-01-10T15:00:00Z"))).not.toEqual(first);
  });

  it("答えた日は次を出さず、毎日答えるとすべての質問を1回ずつ出して終わる", () => {
    const rows: AnswerRow[] = [];
    const seen: string[] = [];
    for (let n = 0; n < DAILY_POOL.length; n += 1) {
      const state = dailyQuestion(rows, "user-1", day(n));
      if (state.kind !== "ask") throw new Error(`${n}日目に質問がない`);
      seen.push(state.question.id);
      rows.push(row(state.question.id, "x", day(n)));
      if (n < DAILY_POOL.length - 1) {
        expect(dailyQuestion(rows, "user-1", day(n))).toEqual({ kind: "answered" });
      }
    }
    expect(new Set(seen).size).toBe(DAILY_POOL.length);
    expect(dailyQuestion(rows, "user-1", day(99))).toEqual({ kind: "finished" });
  });

  it("必須の質問を直しただけの日や、空の答えは「答えた」に数えない", () => {
    expect(dailyQuestion([row("tone", "polite", NOW)], "u", NOW).kind).toBe("ask");
    expect(dailyQuestion([row("favorite_topics", [], NOW)], "u", NOW).kind).toBe("ask");
  });
});

describe("答えの見せ方", () => {
  it("お相手にも見える質問にだけ、そのことを添える", () => {
    for (const q of DAILY_POOL) {
      expect(dailyQuestionNote(q).includes("お相手に見える")).toBe(q.id.startsWith("daily_"));
    }
  });

  it("これまでの答えは、軽い質問だけを選択肢の名前で並べる", () => {
    expect(
      dailyAnswers([
        { question_id: "daily_pet", answer: "cat" },
        { question_id: "daily_rhythm", answer: "night" },
        { question_id: "daily_season", answer: "ない値" },
        { question_id: "favorite_topics", answer: ["travel"] },
      ]),
    ).toEqual([
      { id: "daily_rhythm", label: "朝型？ 夜型？", answer: "夜型" },
      { id: "daily_pet", label: "犬派？ 猫派？", answer: "猫派" },
    ]);
  });
});

describe("あなたのAIのひとこと", () => {
  const base = {
    seed: "user-1",
    style: { tone: "polite", emoji: "none" },
    rows: [row("interests", ["travel"], NOW), row("life_priorities", ["family", "変な値"], NOW)],
    prelaunch: true,
    matchingTonight: false,
    conversations: 0,
  };
  const all = (input: Parameters<typeof agentWord>[0]) =>
    new Set(Array.from({ length: 60 }, (_, n) => agentWord({ ...input, now: day(n) })));

  it("日替わりで変わり、本人の回答を使う", () => {
    const words = all(base);
    expect(words.size).toBeGreaterThanOrEqual(6);
    expect([...words].some((w) => w.includes("「旅行」"))).toBe(true);
    expect([...words].some((w) => w.includes("「家族」"))).toBe(true);
    expect([...words].some((w) => w.includes("変な値"))).toBe(false);
  });

  it("していないことは言わない（事前登録の間・自動を止めている間・まだ話していないとき）", () => {
    for (const w of all({ ...base, conversations: 3 })) expect(w).not.toMatch(/今夜も|3人/);
    for (const w of all({ ...base, prelaunch: false })) expect(w).not.toMatch(/β版|今夜も|0人/);
    const live = [...all({ ...base, prelaunch: false, matchingTonight: true, conversations: 3 })];
    expect(live).toContain("今夜も、お相手を探してきますね。");
    expect(live).toContain("これまでに3人のお相手とお話ししました。");
  });

  it("口調と絵文字は、あなたのAIの話し方に合わせる", () => {
    for (const w of all({ ...base, style: { tone: "casual", emoji: "often" } })) {
      expect(w).toMatch(/✨😊$/);
      expect(w).not.toMatch(/(です|ます|ください)/);
    }
    expect(agentWord({ ...base, style: null, now: NOW })).not.toMatch(/😊/);
  });
});

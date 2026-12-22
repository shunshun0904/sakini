import { describe, expect, it } from "vitest";
import {
  APP_WEB_PAGES,
  HELP_TOPICS,
  PATHS,
  QUESTIONNAIRE,
  QUESTION_HELP,
  RESEARCH_POLICY_ANCHOR,
  helpAppPath,
  helpItemId,
  helpPath,
  helpTopics,
} from "../src";

const all = helpTopics(false).flatMap((topic) => topic.items);

describe("ヘルプ（使い方・よくある質問。設計判断 256）", () => {
  it("話題と質問の id は、ページの中で重ならない（リンクの行き先になる）", () => {
    const ids: string[] = [...HELP_TOPICS.map((topic) => topic.id), ...all.map((item) => item.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it("どの質問にも、答えがある", () => {
    for (const item of all) {
      expect(item.q, item.id).toMatch(/？$/);
      expect(item.a.length, item.id).toBeGreaterThan(0);
      for (const line of item.a) expect(line.trim(), item.id).not.toBe("");
    }
  });

  it("質問のリンクは、その答えを開いて、そこまで移る", () => {
    expect(helpPath("age-check")).toBe("/help?q=age-check#age-check");
    expect(helpPath("settings")).toBe("/help#settings");
    expect(helpPath()).toBe(PATHS.help);
    expect(helpAppPath("age-check")).toBe("/help?view=app&q=age-check#age-check");
    expect(helpAppPath()).toBe("/help?view=app");
  });

  it("URL から読むのは、ある質問の id だけ", () => {
    expect(helpItemId("age-check")).toBe("age-check");
    expect(helpItemId("unknown")).toBeNull();
    expect(helpItemId(null)).toBeNull();
  });

  it("アプリの表示では、Web だけの質問を出さず、支払いに行き着くページへのリンクもない（設計判断 70）", () => {
    const app = helpTopics(true).flatMap((topic) => topic.items);
    expect(app.length).toBeLessThan(all.length);
    expect(app.some((item) => item.webOnly)).toBe(false);
    for (const item of app) {
      if (item.link) expect(APP_WEB_PAGES, item.id).toContain(item.link.page);
      expect(`${item.q}${item.a.join("")}`, item.id).not.toMatch(/料金プラン|月額|円/);
    }
    // 空の話題は出さない
    for (const topic of helpTopics(true)) expect(topic.items.length).toBeGreaterThan(0);
  });

  it("研究・分析の答えは、ポリシーの節へつなぐ（設定の画面から消したリンクの代わり。設計判断 147）", () => {
    const research = all.find((item) => item.id === "research");
    expect(research?.link).toMatchObject({ page: PATHS.privacy, anchor: RESEARCH_POLICY_ANCHOR });
  });

  it("質問票の「くわしく」は、ある設問に付いている", () => {
    const questions = new Set(QUESTIONNAIRE.flatMap((step) => step.questions.map((q) => q.id)));
    for (const [question, item] of Object.entries(QUESTION_HELP)) {
      expect(questions.has(question as never)).toBe(true);
      expect(helpItemId(item ?? null)).toBe(item);
    }
  });
});

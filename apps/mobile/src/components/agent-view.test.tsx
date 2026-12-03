import { fireEvent, render, screen } from "@testing-library/react-native";
import {
  AGENT_ACTION_TEXT,
  AGENT_LIMIT_TEXT,
  type AgentPreviewResponse,
  type Persona,
} from "@sakini/shared";
import { AgentView } from "./agent-view";

const persona: Persona = {
  id: "persona-1",
  version: 2,
  personaText: "ゆうたさんの代わりに話すAIです。週末はカフェ巡りをしています。",
  hardConstraints: {},
  style: { tone: "polite", emoji: "none" },
  generator: { name: "claude", version: "1.0.0" },
  createdAt: "2026-11-24T00:00:00Z",
};

const preview: AgentPreviewResponse = {
  engine: { name: "mock", version: "0.1.0" },
  counterpart: { displayName: "テスト相手", summary: "旅行が好き" },
  messages: [
    { turn: 1, speaker: "a", content: "はじめまして！" },
    { turn: 2, speaker: "b", content: "こんにちは、旅行が好きです。" },
  ],
  judgment: { decision: "ok", score: 0.82, reasons: ["休日の過ごし方が近い"] },
};

function renderAgent(overrides: Partial<Parameters<typeof AgentView>[0]> = {}) {
  const props = {
    initialPersona: persona,
    onboarding: false,
    onGenerate: jest.fn().mockResolvedValue({ ok: true, persona, next: "/onboarding/age" }),
    onPreview: jest.fn().mockResolvedValue({ ok: true, preview }),
    onStart: jest.fn(),
    onEditQuestionnaire: jest.fn(),
    onReportAi: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { props, view: render(<AgentView {...props} />) };
}

describe("AgentView", () => {
  it("まだなければ作り、作ったらサンプル会話と判定を出す", async () => {
    const { props, view } = renderAgent({ initialPersona: null, onboarding: true });
    await view;
    expect(screen.getByText(/自己紹介と話し方を作ります/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "あなたのAIを作る" }));
    expect(props.onGenerate).toHaveBeenCalled();
    expect(await screen.findByLabelText("あなたのAI：はじめまして！")).toBeTruthy();
    expect(screen.getByLabelText("テスト相手のAI：こんにちは、旅行が好きです。")).toBeTruthy();
    expect(screen.getByText(/相性あり（スコア 0.82）/)).toBeTruthy();
    expect(screen.getByText("・休日の過ごし方が近い")).toBeTruthy();
    // 作り直したときは、そのとき返った次の画面へ進む
    await fireEvent.press(screen.getByRole("button", { name: "このAIではじめる" }));
    expect(props.onStart).toHaveBeenCalledWith("/onboarding/age");
  });

  it("年齢確認がまだなら、次は年齢確認（登録の最後の手続き）だと伝える（設計判断 135）", async () => {
    const { props, view } = renderAgent({ onboarding: true, ageVerified: false });
    await view;
    expect(screen.getByText(/次は、登録の最後の手続きの年齢確認です/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "このAIではじめる" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "このAIで決めて、年齢確認へ" }));
    expect(props.onStart).toHaveBeenCalledWith(null);
  });

  it("設定と話し方を出し、サンプル会話は押したときに作る。シェアの画像は出さない", async () => {
    const { props, view } = renderAgent();
    await view;
    expect(screen.getByText(persona.personaText)).toBeTruthy();
    expect(screen.getByText("丁寧語")).toBeTruthy();
    expect(screen.getByText("絵文字なし")).toBeTruthy();
    expect(props.onPreview).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "サンプル会話を見る" }));
    expect(props.onPreview).toHaveBeenCalled();
    expect(await screen.findByText(/仮の会話エンジン/)).toBeTruthy();
    expect(screen.queryByText(/シェア/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "このAIではじめる" }));
    expect(props.onStart).toHaveBeenCalledWith(null);
    await fireEvent.press(screen.getByRole("button", { name: "回答を直す" }));
    expect(props.onEditQuestionnaire).toHaveBeenCalled();
  });

  it("回答を直すのか、同じ回答のまま AI を作り直すのかを、名前と説明で分ける（設計判断 170）", async () => {
    const { props, view } = renderAgent();
    await view;
    expect(screen.getByRole("button", { name: "回答を直す" })).toBeTruthy();
    expect(screen.getByText(AGENT_ACTION_TEXT.editAnswersNote)).toBeTruthy();
    expect(screen.getByText(AGENT_ACTION_TEXT.regenerateNote)).toBeTruthy();
    expect(screen.getByText(AGENT_LIMIT_TEXT.note)).toBeTruthy();
    // 質問そのものを作り直すと読める名前は使わない
    expect(screen.queryByRole("button", { name: /質問票/ })).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "同じ回答でAIを作り直す" }));
    expect(props.onGenerate).toHaveBeenCalledTimes(1);
    expect(props.onEditQuestionnaire).not.toHaveBeenCalled();
    // 作り直したら、続けてサンプル会話も作る
    expect(await screen.findByText(/仮の会話エンジン/)).toBeTruthy();
  });

  it("あなたのAIの設定とサンプル会話を、画面に出ていた内容とともに報告できる", async () => {
    const { props, view } = renderAgent();
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "AI の内容を報告する" }));
    await fireEvent.press(screen.getByRole("radio", { name: "本人らしくない・事実と違う" }));
    await fireEvent.press(screen.getByRole("button", { name: "報告する" }));
    expect(props.onReportAi).toHaveBeenCalledWith({
      source: "persona",
      excerpt: persona.personaText,
      category: "not_me",
    });
    expect(
      screen.getByText("報告を受け付けました。運営が確認し、AI の改善に使います。"),
    ).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "サンプル会話を見る" }));
    await screen.findByText(/仮の会話エンジン/);
    await fireEvent.press(screen.getByRole("button", { name: "AI の内容を報告する" }));
    await fireEvent.press(screen.getByRole("radio", { name: "性的な内容" }));
    await fireEvent.press(screen.getByRole("button", { name: "報告する" }));
    expect(props.onReportAi).toHaveBeenLastCalledWith({
      source: "preview",
      excerpt:
        "あなたのAI：はじめまして！\nテスト相手のAI：こんにちは、旅行が好きです。\n判定の理由：休日の過ごし方が近い",
      category: "sexual",
    });
  });

  it("作れなかった・サンプル会話を作れなかったときは、理由を出す", async () => {
    const { view } = renderAgent({
      onGenerate: jest.fn().mockResolvedValue({ ok: false, message: "AIを作れませんでした。" }),
      onPreview: jest
        .fn()
        .mockResolvedValue({ ok: false, message: "サンプル会話を作れませんでした。" }),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "サンプル会話を見る" }));
    expect(await screen.findByText("サンプル会話を作れませんでした。")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "同じ回答でAIを作り直す" }));
    expect(await screen.findByText("AIを作れませんでした。")).toBeTruthy();
  });
});

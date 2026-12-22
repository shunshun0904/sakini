import { act, fireEvent, render, screen } from "@testing-library/react-native";
import {
  AI_PROMISE_TEXT,
  AGENT_ACTION_TEXT,
  AGENT_BIRTH_TEXT,
  AGENT_LIMIT_TEXT,
  PERSONA_TEXT_FOLD,
  agentGreeting,
  type AgentPreviewResponse,
  type Persona,
} from "@sakini/shared";
import { AgentView } from "./agent-view";

// 端末の「動きを減らす」。既定はオン（作っている段で最短の時間を待たない）にし、待つ動きは個別に確かめる
const mockReduced = jest.fn(() => true);
jest.mock("@/lib/reduced-motion", () => ({ useReducedMotion: () => mockReduced() }));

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
    avatarSeed: "user-1",
    onboarding: false,
    onGenerate: jest.fn().mockResolvedValue({ ok: true, persona, next: "/onboarding/age" }),
    onPreview: jest.fn().mockResolvedValue({ ok: true, preview }),
    onStart: jest.fn(),
    onOpenPromise: jest.fn(),
    onEditQuestionnaire: jest.fn(),
    onReportAi: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { props, view: render(<AgentView {...props} />) };
}

describe("AgentView", () => {
  afterEach(() => {
    mockReduced.mockReturnValue(true);
    jest.useRealTimers();
  });

  it("まだなければ作り、作ったらサンプル会話と判定を出す", async () => {
    const { props, view } = renderAgent({ initialPersona: null, onboarding: true });
    await view;
    expect(screen.getByText(/自己紹介と話し方、見た目を作ります/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "あなたのAIを作る" }));
    expect(props.onGenerate).toHaveBeenCalled();
    // できあがったら、アバターが出てくる（設計判断 201）
    expect(await screen.findByText(AGENT_BIRTH_TEXT.born)).toBeTruthy();
    expect(screen.getByLabelText(AGENT_BIRTH_TEXT.avatarLabel)).toBeTruthy();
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

  describe("アバターと、作るときの演出（設計判断 201）", () => {
    it("アバターを名前付きの画像として出し、話し方に合わせたあいさつを添える", async () => {
      const { view } = renderAgent();
      await view;
      expect(screen.getByLabelText(AGENT_BIRTH_TEXT.avatarLabel)).toBeTruthy();
      expect(
        screen.getByLabelText(`あなたのAIのあいさつ：${agentGreeting(persona.style)}`),
      ).toBeTruthy();
      // ふだんは「できました」を出さない（作った直後だけ）
      expect(screen.queryByText(AGENT_BIRTH_TEXT.born)).toBeNull();
    });

    it("作っている間は段を順に見せ、早くできても最短の時間は待ってから、アバターが出てくる", async () => {
      mockReduced.mockReturnValue(false);
      jest.useFakeTimers();
      const { props, view } = renderAgent();
      await view;
      await fireEvent.press(screen.getByRole("button", { name: AGENT_ACTION_TEXT.regenerate }));
      expect(props.onGenerate).toHaveBeenCalledTimes(1);
      expect(screen.getByText(AGENT_BIRTH_TEXT.recreating)).toBeTruthy();
      expect(screen.getByText(AGENT_BIRTH_TEXT.steps[0])).toBeSelected();
      // 作っている間は、設定のカードの代わりに段を出す
      expect(screen.queryByText(persona.personaText)).toBeNull();

      // 段は 0.2 秒ごとに経った時間を確かめて進める（区切りを過ぎた次の確かめで切り替わる）
      await act(async () => {
        await jest.advanceTimersByTimeAsync(AGENT_BIRTH_TEXT.stepMs + 200);
      });
      expect(screen.getByText(AGENT_BIRTH_TEXT.steps[0])).not.toBeSelected();
      expect(screen.getByText(AGENT_BIRTH_TEXT.steps[1])).toBeSelected();
      // 作り終えていても、最短の時間まではアバターを出さない
      expect(screen.queryByText(AGENT_BIRTH_TEXT.born)).toBeNull();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(AGENT_BIRTH_TEXT.minMs);
      });
      expect(screen.getByText(AGENT_BIRTH_TEXT.born)).toBeTruthy();
      expect(screen.getByLabelText(AGENT_BIRTH_TEXT.avatarLabel)).toBeTruthy();
      expect(screen.queryByText(AGENT_BIRTH_TEXT.recreating)).toBeNull();
      // 続けてサンプル会話も作る
      expect(props.onPreview).toHaveBeenCalledTimes(1);
    });

    it("作れなかったときは、最短の時間を待たずに段を閉じて理由を出す", async () => {
      mockReduced.mockReturnValue(false);
      jest.useFakeTimers();
      const { view } = renderAgent({
        onGenerate: jest.fn().mockResolvedValue({ ok: false, message: "AIを作れませんでした。" }),
      });
      await view;
      await fireEvent.press(screen.getByRole("button", { name: AGENT_ACTION_TEXT.regenerate }));
      expect(screen.getByText("AIを作れませんでした。")).toBeTruthy();
      expect(screen.queryByText(AGENT_BIRTH_TEXT.recreating)).toBeNull();
      // 前の設定とアバターに戻る
      expect(screen.getByText(persona.personaText)).toBeTruthy();
      expect(screen.getByLabelText(AGENT_BIRTH_TEXT.avatarLabel)).toBeTruthy();
    });

    it("設定の文章が長ければ、はじめは3行だけ見せ、「続きを読む」で開いて「閉じる」で戻す", async () => {
      const long = {
        ...persona,
        personaText:
          "ゆうたさんの代わりに話すAIです。\n・会社員／未婚／子ども：いない\n・趣味：旅行、カフェ巡り、映画\n・休日は友人と出かけることが多く、新しいお店を探すのが好きです。",
      };
      const { view } = renderAgent({ initialPersona: long });
      await view;
      const text = screen.getByText(long.personaText);
      expect(text.props.numberOfLines).toBe(PERSONA_TEXT_FOLD.lines);
      const more = screen.getByRole("button", { name: PERSONA_TEXT_FOLD.more });
      expect(more).not.toBeExpanded();

      await fireEvent.press(more);
      expect(screen.getByText(long.personaText).props.numberOfLines).toBeUndefined();
      const less = screen.getByRole("button", { name: PERSONA_TEXT_FOLD.less });
      expect(less).toBeExpanded();

      await fireEvent.press(less);
      expect(screen.getByText(long.personaText).props.numberOfLines).toBe(PERSONA_TEXT_FOLD.lines);
    });

    it("設定の文章が短ければ、畳まずに全部見せる", async () => {
      const { view } = renderAgent();
      await view;
      expect(screen.getByText(persona.personaText).props.numberOfLines).toBeUndefined();
      expect(screen.queryByRole("button", { name: PERSONA_TEXT_FOLD.more })).toBeNull();
    });
  });

  it("あなたのAIの約束を開ける（設計判断 250）", async () => {
    const { props, view } = renderAgent();
    await view;
    await fireEvent.press(screen.getByRole("link", { name: AI_PROMISE_TEXT.link }));
    expect(props.onOpenPromise).toHaveBeenCalledTimes(1);
  });
});

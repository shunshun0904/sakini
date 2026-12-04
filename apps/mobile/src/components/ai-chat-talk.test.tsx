import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  AI_CHAT_ERROR_TEXT,
  AI_CHAT_TEXT,
  type AiChatResponse,
  type AiChatSendResponse,
  type AiChatTurn,
} from "@sakini/shared";
import { AI_CHAT_POLL_MS, AiChatTalk, type AiChatActions } from "./ai-chat-talk";

const usage = { turnsToday: 0, turnsPerDay: 10, peopleToday: 0, peoplePerDay: 3 };
const ANSWER = "休日は、カフェ巡りをしています。";

function talk(overrides: Partial<AiChatResponse["talk"]> = {}): AiChatResponse["talk"] {
  return { enabled: true, available: true, enjoyed: false, turns: [], usage, ...overrides };
}

function turn(id: number, question: string, answer: string | null): AiChatTurn {
  return {
    id,
    question,
    answer,
    createdAt: "2026-12-04T10:00:00+09:00",
    answeredAt: answer === null ? null : "2026-12-04T10:00:03+09:00",
  };
}

function makeActions(overrides: Partial<AiChatActions> = {}) {
  return {
    reload: jest.fn(async (): Promise<AiChatResponse> => ({ talk: talk(), received: [] })),
    send: jest.fn(async (question: string): Promise<AiChatSendResponse> => ({
      turn: turn(1, question, ANSWER),
      usage: { ...usage, turnsToday: 1, peopleToday: 1 },
    })),
    setEnjoyed: jest.fn(async (enjoyed: boolean) => ({ enjoyed })),
    ...overrides,
  };
}

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderTalk(
  initial: AiChatResponse["talk"] = talk(),
  actions: AiChatActions = makeActions(),
  onReport = jest.fn(async () => undefined),
) {
  await render(
    <AiChatTalk counterpartName="そうた" initial={initial} actions={actions} onReport={onReport} />,
  );
  return { actions, onReport };
}

const questionBox = () => screen.getByLabelText(AI_CHAT_TEXT.questionLabel);
const sendButton = () => screen.getByRole("button", { name: AI_CHAT_TEXT.send });

/** 返事を待たせる送信（resolve を呼ぶまで返事が届かない） */
function deferredSend() {
  let resolve: (value: AiChatSendResponse) => void = () => undefined;
  const send = jest.fn(
    (_question: string) =>
      new Promise<AiChatSendResponse>((done) => {
        resolve = done;
      }),
  );
  return { send, resolve: (value: AiChatSendResponse) => resolve(value) };
}

describe("AiChatTalk", () => {
  it("送る前に、会話はお相手も読めることを伝え、今日あと何回話せるかを出す", async () => {
    await renderTalk();
    expect(screen.getByRole("header", { name: "そうたさんのAIと話す" })).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TEXT.lead("そうた"))).toBeTruthy();
    expect(
      screen.getByText("この会話は、そうたさんも読めます。連絡先やURLは送れません。"),
    ).toBeTruthy();
    expect(screen.getByText("今日は、あと10回話せます。")).toBeTruthy();
    expect(screen.getByText("0/300")).toBeTruthy();
    // 入力欄の読み上げにも、送る前に伝えること（お相手も読める）を添える
    expect(questionBox().props.accessibilityHint).toBe(AI_CHAT_TEXT.notice("そうた"));
    // 何も書いていない間は送れない。まだ話していないので「楽しかった」と本人へつなぐ一言は出さない
    expect(sendButton()).toBeDisabled();
    expect(screen.queryByRole("togglebutton", { name: AI_CHAT_TEXT.enjoyed })).toBeNull();
    expect(screen.queryByText(AI_CHAT_TEXT.continueWithPerson("そうた"))).toBeNull();
  });

  it("質問を送ると、返事を作っている間は「返事を作っています…」を出し、返事が届いたら回数を減らして本人へつなぐ", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const { send, resolve } = deferredSend();
    await renderTalk(talk(), makeActions({ send }));
    await fireEvent.changeText(questionBox(), "  休日は何をしていますか？ ");
    expect(screen.getByText("15/300")).toBeTruthy();
    await fireEvent.press(sendButton());
    expect(send).toHaveBeenCalledWith("休日は何をしていますか？");
    expect(screen.getByText("休日は何をしていますか？")).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TEXT.replying)).toBeTruthy();
    expect(questionBox().props.value).toBe("");

    await act(async () => {
      resolve({
        turn: turn(7, "休日は何をしていますか？", ANSWER),
        usage: { ...usage, turnsToday: 1, peopleToday: 1 },
      });
    });
    expect(screen.getByText(ANSWER)).toBeTruthy();
    expect(screen.queryByText(AI_CHAT_TEXT.replying)).toBeNull();
    expect(screen.getByText("今日は、あと9回話せます。")).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TEXT.continueWithPerson("そうた"))).toBeTruthy();
    // 吹き出しには、自分の質問とお相手の AI の返事の名前を添える
    expect(screen.getByText(AI_CHAT_TEXT.you)).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TEXT.counterpartAi("そうた"))).toBeTruthy();
    // 画面の読み上げを使う人には、届いた返事を読み上げる
    expect(announce).toHaveBeenCalledWith(`そうたさんのAI：${ANSWER}`);
    announce.mockRestore();
  });

  it("「楽しかった」は押すたびに切り替わり、保存できなければ元に戻す（お相手には知らせない）", async () => {
    const setEnjoyed = jest
      .fn(async (enjoyed: boolean) => ({ enjoyed }))
      .mockRejectedValueOnce(new Error("offline"));
    const { actions } = await renderTalk(
      talk({ turns: [turn(1, "休日は？", ANSWER)] }),
      makeActions({ setEnjoyed }),
    );
    expect(screen.getByText(AI_CHAT_TEXT.enjoyedHelp)).toBeTruthy();
    // 切り替えのボタン（読み上げでは、オン・オフを伝える）
    const toggle = () => screen.getByRole("togglebutton", { name: AI_CHAT_TEXT.enjoyed });
    const checked = () => toggle().props.accessibilityState?.checked;
    expect(checked()).toBe(false);

    // 1回目は保存できず、元に戻して理由を出す
    await fireEvent.press(toggle());
    expect(actions.setEnjoyed).toHaveBeenLastCalledWith(true);
    expect(checked()).toBe(false);
    expect(screen.getByText(AI_CHAT_TEXT.sendFailed)).toBeTruthy();

    await fireEvent.press(toggle());
    expect(checked()).toBe(true);
    expect(screen.queryByText(AI_CHAT_TEXT.sendFailed)).toBeNull();
    await fireEvent.press(toggle());
    expect(actions.setEnjoyed).toHaveBeenLastCalledWith(false);
    expect(checked()).toBe(false);
  });

  it("話せなくなったら（運営が止めた・お相手が受け付けない設定にしたなど）、入力欄を閉じて理由を出す", async () => {
    const send = jest.fn(async () => {
      throw new ApiError("precondition_failed", AI_CHAT_ERROR_TEXT.unavailable, 412);
    });
    const { actions } = await renderTalk(talk(), makeActions({ send }));
    await fireEvent.changeText(questionBox(), "好きな食べ物は？");
    await fireEvent.press(sendButton());
    expect(screen.getByText(AI_CHAT_ERROR_TEXT.unavailable)).toBeTruthy();
    expect(screen.queryByLabelText(AI_CHAT_TEXT.questionLabel)).toBeNull();
    // 送れなかった質問は、会話に残さない
    expect(screen.queryByText("好きな食べ物は？")).toBeNull();
    expect(actions.reload).not.toHaveBeenCalled();
  });

  it("回数の上限に当たったら、質問を戻して理由を出し、いまの回数を読み直す", async () => {
    const send = jest.fn(async () => {
      throw new ApiError("rate_limited", AI_CHAT_ERROR_TEXT.turnsLimited, 429);
    });
    const reload = jest.fn(async (): Promise<AiChatResponse> => ({
      talk: talk({ usage: { ...usage, turnsToday: 10, peopleToday: 1 } }),
      received: [],
    }));
    await renderTalk(talk(), makeActions({ send, reload }));
    await fireEvent.changeText(questionBox(), "好きな食べ物は？");
    await fireEvent.press(sendButton());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(questionBox().props.value).toBe("好きな食べ物は？");
    // 理由は、送ったときの文言と、読み直した回数の両方に出る
    expect(screen.getAllByText(AI_CHAT_ERROR_TEXT.turnsLimited)).toHaveLength(2);
    expect(sendButton()).toBeDisabled();
  });

  it("今日はもう話せないときは、回数と人数のどちらの上限かを伝え、書けない", async () => {
    await renderTalk(talk({ usage: { ...usage, turnsToday: 10, peopleToday: 1 } }));
    expect(screen.getByText(AI_CHAT_ERROR_TEXT.turnsLimited)).toBeTruthy();
    expect(questionBox().props.editable).toBe(false);
    expect(sendButton()).toBeDisabled();

    await renderTalk(talk({ usage: { ...usage, turnsToday: 0, peopleToday: 3 } }));
    expect(screen.getByText(AI_CHAT_ERROR_TEXT.peopleLimited)).toBeTruthy();
  });

  it("話せない間も、話した会話は読める（入力欄と本人へつなぐ一言は出さない）", async () => {
    await renderTalk(talk({ available: false, turns: [turn(1, "休日は？", ANSWER)] }));
    expect(screen.getByText(ANSWER)).toBeTruthy();
    expect(screen.queryByLabelText(AI_CHAT_TEXT.questionLabel)).toBeNull();
    expect(screen.queryByText(AI_CHAT_TEXT.continueWithPerson("そうた"))).toBeNull();
    // 「楽しかった」は、話した会話があれば付けられる
    expect(screen.getByRole("togglebutton", { name: AI_CHAT_TEXT.enjoyed })).toBeTruthy();
  });

  it("開いたときに返事を作っている質問があれば、返事が届くまで読み直す", async () => {
    jest.useFakeTimers();
    try {
      const reload = jest
        .fn(async (): Promise<AiChatResponse> => ({
          talk: talk({ turns: [turn(1, "休日は？", ANSWER)] }),
          received: [],
        }))
        .mockResolvedValueOnce({
          talk: talk({ turns: [turn(1, "休日は？", null)] }),
          received: [],
        });
      await renderTalk(talk({ turns: [turn(1, "休日は？", null)] }), makeActions({ reload }));
      expect(screen.getByText(AI_CHAT_TEXT.replying)).toBeTruthy();

      // 1回目はまだ返事がなく、2回目で届く
      await act(async () => {
        jest.advanceTimersByTime(AI_CHAT_POLL_MS);
      });
      expect(reload).toHaveBeenCalledTimes(1);
      expect(screen.getByText(AI_CHAT_TEXT.replying)).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(AI_CHAT_POLL_MS);
      });
      expect(reload).toHaveBeenCalledTimes(2);
      expect(screen.getByText(ANSWER)).toBeTruthy();

      // 返事が届いたら、もう読み直さない
      await act(async () => {
        jest.advanceTimersByTime(AI_CHAT_POLL_MS * 3);
      });
      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("AI の返事ごとに報告でき、どの返事への報告かを送る（設計判断 74）", async () => {
    const { onReport } = await renderTalk(
      talk({ turns: [turn(3, "休日は？", ANSWER), turn(4, "好きな食べ物は？", "和食です。")] }),
    );
    const reports = screen.getAllByRole("button", { name: AI_CHAT_TEXT.reportAnswer });
    expect(reports).toHaveLength(2);
    await fireEvent.press(reports[1]!);
    await fireEvent.press(screen.getByRole("radio", { name: "不快・攻撃的な内容" }));
    await fireEvent.press(screen.getByRole("button", { name: "報告する" }));
    expect(onReport).toHaveBeenCalledWith({
      source: "ai_chat",
      turnId: 4,
      category: "offensive",
    });
    expect(
      screen.getByText("報告を受け付けました。運営が確認し、AI の改善に使います。"),
    ).toBeTruthy();
  });
});

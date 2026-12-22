import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet, type ViewStyle } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  VOICE_REQUEST_TEXT,
  AI_CHAT_TEXT,
  COMPATIBILITY_TEXT,
  TALK_TEXT,
  type AiChatResponse,
} from "@sakini/shared";
import type { ProposalDetail } from "@/lib/proposals";
import { SCREEN_MAX_WIDTH } from "@/theme";
import type { AiChatActions } from "./ai-chat-talk";
import { ProposalDetailView } from "./proposal-detail-view";

// 大きく見る写真の画面（photo-viewer.tsx）が、端末のふちの余白を読む
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

// 画面の大きさ（大きい画面のテストだけ替え、テストのたびにスマホの幅へ戻す）
const mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}));
afterEach(() => {
  mockWindow.width = 390;
});

const base: ProposalDetail = {
  id: "p1",
  sessionId: "s1",
  counterpartId: "u2",
  name: "あやね",
  age: 30,
  area: "東京都",
  interests: [
    { value: "travel", label: "旅行", common: true },
    { value: "gourmet", label: "グルメ・カフェ", common: false },
  ],
  priorities: ["家族"],
  marriageIntent: "まだわからない",
  personaText: "都内で働いています。",
  reasons: ["休日の過ごし方が近い"],
  compatibility: 83,
  messages: Array.from({ length: 8 }, (_, i) => ({
    turn: i + 1,
    speaker: i % 2 === 0 ? ("a" as const) : ("b" as const),
    content: `発言${i + 1}`,
  })),
  voicedTurns: [],
  mySide: "b",
  labels: { a: "あやねさんのAI", b: "あなたのAI" },
  view: "awaiting_you",
  talk: "legacy",
  likesFrom: null,
  talkDay: null,
  talkDays: null,
  talkNextAt: null,
  expiresAt: "2026-11-27T00:00:00Z",
  matchId: null,
  photoUrls: [],
  myName: "ゆうた",
  myPhotoUrl: null,
  myAvatar: null,
};

/** いまの時刻（日本時間 11月24日 21:00） */
const NOW = new Date("2026-11-24T12:00:00Z");

/**
 * AI どうしが話している途中（2日目まで見えている。設計判断 197）。判定の理由と相性の目安は、
 * 会話が終わるまで読み込みで外している
 */
const talking: ProposalDetail = {
  ...base,
  reasons: [],
  compatibility: null,
  messages: [1, 2, 7, 8].map((turn) => ({
    turn,
    speaker: turn % 2 === 1 ? ("a" as const) : ("b" as const),
    content: `発言${turn}`,
    day: turn <= 6 ? 1 : 2,
  })),
  talk: "talking",
  likesFrom: "2026-11-25T21:00:00Z",
  talkDay: 2,
  talkDays: 3,
  // 日本時間の22:10
  talkNextAt: "2026-11-24T13:10:00Z",
};

/** AIとの会話（設計判断 190）。運営が使えるようにしていて、まだ話していない */
const aiChat: AiChatResponse = {
  talk: {
    enabled: true,
    available: true,
    enjoyed: false,
    turns: [],
    usage: { turnsToday: 0, turnsPerDay: 10, peopleToday: 0, peoplePerDay: 3 },
  },
  received: [],
};

const answered = {
  id: 5,
  question: "休日は何をしていますか？",
  answer: "カフェ巡りをしています。",
  createdAt: "2026-12-04T10:00:00+09:00",
  answeredAt: "2026-12-04T10:00:03+09:00",
};

const aiChatActions: AiChatActions = {
  reload: jest.fn(async () => aiChat),
  send: jest.fn(async () => ({ turn: answered, usage: aiChat.talk.usage })),
  setEnjoyed: jest.fn(async (enjoyed: boolean) => ({ enjoyed })),
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderDetail(
  data: ProposalDetail,
  {
    onReport = jest.fn(async () => undefined),
    onReportAi = jest.fn(async () => undefined),
    onBlock = jest.fn(async () => undefined),
    onVoiceRequest = jest.fn(async () => undefined),
    chat = null,
    now = NOW,
  }: {
    onReport?: jest.Mock;
    onReportAi?: jest.Mock;
    onBlock?: jest.Mock;
    onVoiceRequest?: jest.Mock;
    chat?: AiChatResponse | null;
    now?: Date;
  } = {},
) {
  const onOpenChat = jest.fn();
  await render(
    <ProposalDetailView
      data={data}
      aiChat={chat}
      aiChatActions={aiChatActions}
      onReport={onReport}
      onReportAi={onReportAi}
      onBlock={onBlock}
      onVoiceRequest={onVoiceRequest}
      onOpenChat={onOpenChat}
      now={now}
    />,
  );
  return { onReport, onReportAi, onBlock, onVoiceRequest, onOpenChat };
}

describe("ProposalDetailView", () => {
  it("名前・共通の趣味・AIの感想（理由と相性の目安）・自己紹介を出し、前の流れの会話は4件まで見せて続きを開ける", async () => {
    await renderDetail(base);
    expect(screen.getByRole("header", { name: "あやね　30歳" })).toBeTruthy();
    expect(screen.getByLabelText("旅行（共通）")).toBeTruthy();
    expect(screen.getByRole("header", { name: `✦ ${TALK_TEXT.impressionTitle}` })).toBeTruthy();
    expect(screen.getByText("休日の過ごし方が近い")).toBeTruthy();
    // 相性の目安は、AIの感想の中に、意味の説明と一緒に1つだけ出す
    expect(screen.getAllByText("相性 83%")).toHaveLength(1);
    expect(
      screen.getByText(`${TALK_TEXT.impressionLead}相性の％は、${COMPATIBILITY_TEXT.note}`),
    ).toBeTruthy();
    expect(screen.getByText("都内で働いています。")).toBeTruthy();
    // 前の流れの会話は、日ごとに区切らない
    expect(screen.queryByText(TALK_TEXT.dayLabel(1))).toBeNull();
    expect(screen.getByText("発言4")).toBeTruthy();
    expect(screen.queryByText("発言5")).toBeNull();
    await fireEvent.press(screen.getByText("続きを読む（残り4件）"));
    expect(screen.getByText("発言8")).toBeTruthy();
    expect(screen.getByText("会話の続きを閉じる")).toBeTruthy();
  });

  it("あなたのAIを作っていれば、AIの感想の見出しと、会話のあなたのAIの名前の横に、アバターを出す（設計判断 201）", async () => {
    await renderDetail({
      ...talking,
      talk: "ended",
      reasons: ["話のテンポが合う"],
      compatibility: 72,
      myAvatar: { seed: "u1", style: { tone: "casual" } },
    });
    // 見出しの光の印の代わりに、アバター
    expect(screen.getByRole("header", { name: TALK_TEXT.impressionTitle })).toBeTruthy();
    expect(screen.queryByRole("header", { name: `✦ ${TALK_TEXT.impressionTitle}` })).toBeNull();
    // 見出しに1つと、あなたのAIの発言（発言2・発言8）の名前の横に1つずつ（飾りなので読み上げない）
    expect(screen.getAllByTestId("agent-avatar", { includeHiddenElements: true })).toHaveLength(3);
    expect(screen.queryAllByTestId("agent-avatar")).toHaveLength(0);
  });

  it("あなたのAIの話し方を読めないときは、アバターを出さず、今までの光の印にする", async () => {
    await renderDetail(base);
    expect(screen.getByRole("header", { name: `✦ ${TALK_TEXT.impressionTitle}` })).toBeTruthy();
    expect(screen.queryAllByTestId("agent-avatar", { includeHiddenElements: true })).toHaveLength(
      0,
    );
  });

  it("いいねした後は、相手の返事を待っていることだけを伝える（見送られたかは出さない）", async () => {
    await renderDetail({ ...base, view: "awaiting_partner" });
    expect(screen.getByText("いいねしました！")).toBeTruthy();
    expect(screen.getByText(/あやねさんの返事を待っています/)).toBeTruthy();
    expect(screen.getByText(/（期限：11月27日（金）9:00）。$/)).toBeTruthy();
  });

  it("AI どうしが話している途中は、何日目かと、いいねを受け付け始める時刻を出し、会話を日ごとに区切る（設計判断 197）", async () => {
    await renderDetail(talking);
    expect(screen.getByText(TALK_TEXT.progress(2, 3))).toBeTruthy();
    expect(
      screen.getByText(
        `${TALK_TEXT.schedule}${TALK_TEXT.likesFrom("2026-11-25T21:00:00Z")}${TALK_TEXT.declineAnytime}${TALK_TEXT.impressionLater}`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("header", { name: TALK_TEXT.dayLabel(1) })).toBeTruthy();
    expect(screen.getByRole("header", { name: TALK_TEXT.dayLabel(2) })).toBeTruthy();
    expect(screen.getByLabelText(`AIどうしの会話（${TALK_TEXT.dayLabel(2)}）`)).toBeTruthy();
    // 数晩の会話は畳まず、続きが届くことを書く
    expect(screen.getByText("発言8")).toBeTruthy();
    expect(screen.queryByText(/続きを読む/)).toBeNull();
    expect(screen.getByText("次は22時ごろに届きます。")).toBeTruthy();
    // AIの感想（相性の目安）は会話が終わってから
    expect(screen.queryByRole("header", { name: `✦ ${TALK_TEXT.impressionTitle}` })).toBeNull();
    expect(screen.queryByText(/相性/)).toBeNull();
  });

  it("話している途中でも、いいねを受け付け始めたら、そのことを書く", async () => {
    await renderDetail(talking, { now: new Date("2026-11-25T22:00:00Z") });
    expect(
      screen.getByText(
        `${TALK_TEXT.schedule}${TALK_TEXT.likesOpenDuringTalk}${TALK_TEXT.impressionLater}`,
      ),
    ).toBeTruthy();
  });

  it("話している途中にいいねしたら、会話が続くことを伝え、期限は出さない", async () => {
    await renderDetail({ ...talking, view: "awaiting_partner" });
    expect(screen.getByText(TALK_TEXT.progress(2, 3))).toBeTruthy();
    expect(screen.getByText(`${TALK_TEXT.schedule}${TALK_TEXT.impressionLater}`)).toBeTruthy();
    expect(screen.getByText(TALK_TEXT.likedDuringTalk("あやね"))).toBeTruthy();
    expect(screen.queryByText(/期限/)).toBeNull();
  });

  it("会話が終わったら、AIの感想を読んで決めるよう案内する", async () => {
    await renderDetail({
      ...talking,
      talk: "ended",
      reasons: ["話のテンポが合う", "休日の過ごし方が違う"],
      compatibility: 58,
    });
    expect(screen.getByText(TALK_TEXT.ended)).toBeTruthy();
    expect(
      screen.getByText("会話の全体と「AIの感想」を読んで、本マッチングするか決めましょう。"),
    ).toBeTruthy();
    expect(screen.getByRole("header", { name: `✦ ${TALK_TEXT.impressionTitle}` })).toBeTruthy();
    expect(screen.getByText("休日の過ごし方が違う")).toBeTruthy();
    expect(screen.getByText("相性 58%")).toBeTruthy();
    expect(screen.queryByText(TALK_TEXT.progress(2, 3))).toBeNull();
    expect(screen.queryByText(/に届きます。|また届きます。/)).toBeNull();
    expect(screen.getByRole("header", { name: TALK_TEXT.dayLabel(2) })).toBeTruthy();
  });

  it("本マッチングしたら知らせ、「メッセージを送る」でやり取りを開く", async () => {
    const { onOpenChat } = await renderDetail({ ...base, view: "matched", matchId: "m1" });
    expect(screen.getByText("本マッチングしました！")).toBeTruthy();
    await fireEvent.press(screen.getByText("メッセージを送る"));
    expect(onOpenChat).toHaveBeenCalledWith("m1");
  });

  it.each([
    ["not_matched", "今回は本マッチングしませんでした"],
    ["ended", "この本マッチングは終了しました"],
    ["declined", "このお相手は見送りました"],
    ["expired", "回答の期限が過ぎました"],
  ] as const)("%s のときは「%s」と出す", async (view, title) => {
    await renderDetail({ ...base, view });
    expect(screen.getByText(title)).toBeTruthy();
  });

  it("通報は種類を選ぶまで送れず、送るとブロックも一緒にする（くわしい内容は任意）", async () => {
    const { onReport } = await renderDetail(base);
    await fireEvent.press(screen.getByText("通報する"));
    expect(screen.getByText("あやねさんを通報する理由")).toBeTruthy();
    const submit = () => screen.getAllByText("通報する").at(-1)!;
    await fireEvent.press(submit());
    expect(onReport).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("radio", { name: "18歳未満かもしれない" }));
    await fireEvent.press(submit());
    expect(onReport).toHaveBeenCalledWith({ category: "minor", block: true });
    expect(
      screen.getByText("通報を受け付け、ブロックしました。運営が内容を確認します。"),
    ).toBeTruthy();
  });

  it("「その他」はくわしい内容を書くまで送れない。ブロックは外せる", async () => {
    const { onReport } = await renderDetail(base);
    await fireEvent.press(screen.getByText("通報する"));
    await fireEvent.press(screen.getByRole("radio", { name: "その他" }));
    const submit = () => screen.getAllByText("通報する").at(-1)!;
    await fireEvent.press(submit());
    expect(onReport).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("くわしい内容"), "  不快な発言  ");
    await fireEvent.press(
      screen.getByRole("checkbox", {
        name: "この方をブロックする（メッセージは終了し、今後ペアになりません）",
      }),
    );
    await fireEvent.press(submit());
    expect(onReport).toHaveBeenCalledWith({
      category: "other",
      reason: "不快な発言",
      block: false,
    });
    expect(screen.getByText("通報を受け付けました。運営が内容を確認します。")).toBeTruthy();
  });

  it("AIどうしの会話とお相手の自己紹介を、理由を選んで報告できる", async () => {
    const { onReportAi } = await renderDetail(base);
    const links = screen.getAllByRole("button", { name: "AI の内容を報告する" });
    expect(links).toHaveLength(2);

    // 下にある AIどうしの会話の報告（会話はサーバーが会話ログから写すので、内容は送らない）
    await fireEvent.press(links[1]!);
    const submit = () => screen.getByRole("button", { name: "報告する" });
    await fireEvent.press(submit());
    expect(onReportAi).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("radio", { name: "不快・攻撃的な内容" }));
    await fireEvent.changeText(screen.getByLabelText("くわしい内容"), "  言い方がきつい  ");
    await fireEvent.press(submit());
    expect(onReportAi).toHaveBeenCalledWith({
      source: "conversation",
      sessionId: "s1",
      category: "offensive",
      detail: "言い方がきつい",
    });
    expect(
      screen.getByText("報告を受け付けました。運営が確認し、AI の改善に使います。"),
    ).toBeTruthy();

    // 自己紹介の報告は、画面に出ていた内容を送る
    await fireEvent.press(screen.getByRole("button", { name: "AI の内容を報告する" }));
    await fireEvent.press(screen.getByRole("radio", { name: "本人らしくない・事実と違う" }));
    await fireEvent.press(submit());
    expect(onReportAi).toHaveBeenLastCalledWith({
      source: "profile",
      sessionId: "s1",
      excerpt: "都内で働いています。",
      category: "not_me",
    });
  });

  it("AI の内容の報告に失敗したら、理由を出して送り直せる", async () => {
    const onReportAi = jest.fn(async () => {
      throw new ApiError("rate_limited", "しばらく時間をおいてお試しください。", 429);
    });
    await renderDetail({ ...base, personaText: null }, { onReportAi });
    await fireEvent.press(screen.getByRole("button", { name: "AI の内容を報告する" }));
    await fireEvent.press(screen.getByRole("radio", { name: "その他" }));
    await fireEvent.press(screen.getByRole("button", { name: "報告する" }));
    expect(screen.getByText("しばらく時間をおいてお試しください。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "報告する" })).toBeTruthy();
  });

  it("ブロックは確かめてから行い、失敗したら理由を出す", async () => {
    const onBlock = jest.fn(async () => {
      throw new ApiError(
        "internal_error",
        "ブロックできませんでした。時間をおいてお試しください。",
        500,
      );
    });
    await renderDetail(base, { onBlock });
    await fireEvent.press(screen.getByText("ブロックする"));
    expect(screen.getByText(/今後この方とはペアになりません/)).toBeTruthy();
    await fireEvent.press(screen.getAllByText("ブロックする").at(-1)!);
    expect(onBlock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("ブロックできませんでした。時間をおいてお試しください。")).toBeTruthy();
  });

  it("AIとの会話：運営が使えるようにしている間だけ、お相手の AI と話す欄を出す（設計判断 190）", async () => {
    const title = () => screen.queryByRole("header", { name: AI_CHAT_TEXT.title("あやね") });
    // 読めなかったとき・運営が止めているときは出さない
    await renderDetail(base);
    expect(title()).toBeNull();
    await renderDetail(base, { chat: { ...aiChat, talk: { ...aiChat.talk, enabled: false } } });
    expect(title()).toBeNull();

    await renderDetail(base, { chat: aiChat });
    expect(title()).toBeTruthy();
    expect(screen.getByLabelText(AI_CHAT_TEXT.questionLabel)).toBeTruthy();

    // 話せなくなっても（返事を送った・期限が切れたなど）、話した会話は読める。話していなければ出さない
    await renderDetail(base, {
      chat: { ...aiChat, talk: { ...aiChat.talk, available: false, turns: [answered] } },
    });
    expect(title()).toBeTruthy();
    expect(screen.getByText("カフェ巡りをしています。")).toBeTruthy();
    expect(screen.queryByLabelText(AI_CHAT_TEXT.questionLabel)).toBeNull();
    await renderDetail(base, { chat: { ...aiChat, talk: { ...aiChat.talk, available: false } } });
    expect(title()).toBeNull();
  });

  it("お相手が自分の AI と話した会話を、持ち主が読めて、返事を報告できる", async () => {
    const { onReportAi } = await renderDetail(
      { ...base, view: "awaiting_partner" },
      { chat: { talk: { ...aiChat.talk, available: false }, received: [answered] } },
    );
    expect(
      screen.getByRole("header", { name: "あやねさんが、あなたのAIと話しました" }),
    ).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TEXT.receivedLead("あやね"))).toBeTruthy();
    expect(screen.getByText(AI_CHAT_TEXT.receivedReport)).toBeTruthy();
    // 質問はお相手の名前、返事は「あなたのAI」として出す
    const list = within(screen.getByLabelText("あやねさんが、あなたのAIと話しました"));
    expect(list.getByText("あやねさん")).toBeTruthy();
    expect(list.getByText(AI_CHAT_TEXT.myAi)).toBeTruthy();
    expect(list.getByText("休日は何をしていますか？")).toBeTruthy();
    expect(list.getByText("カフェ巡りをしています。")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: AI_CHAT_TEXT.reportAnswer }));
    await fireEvent.press(screen.getByRole("radio", { name: "性的な内容" }));
    await fireEvent.press(screen.getByRole("button", { name: "報告する" }));
    expect(onReportAi).toHaveBeenCalledWith({ source: "ai_chat", turnId: 5, category: "sexual" });
  });

  it("大切にしていることと結婚についての考えを出す。なければ項目ごと出さない（設計判断 243）", async () => {
    await renderDetail({
      ...base,
      priorities: ["家族", "仕事"],
      marriageIntent: "いい人がいれば結婚したい",
    });
    expect(screen.getByLabelText("大切にしていること：家族・仕事")).toBeTruthy();
    expect(screen.getByLabelText("結婚についての考え：いい人がいれば結婚したい")).toBeTruthy();
    await renderDetail({ ...base, priorities: [], marriageIntent: null });
    expect(screen.queryByText("大切にしていること")).toBeNull();
    expect(screen.queryByText("結婚についての考え")).toBeNull();
  });

  it("写真がない人には、そのことを書く。見えなくなった人（住まいが返らない）には書かない", async () => {
    await renderDetail({ ...base, photoUrls: [] });
    expect(screen.getByText("写真はまだありません")).toBeTruthy();
    await renderDetail({ ...base, photoUrls: [], area: null });
    expect(screen.queryByText("写真はまだありません")).toBeNull();
  });

  it("写真を押すと大きく見られ、前後に送って閉じられる（設計判断 243）", async () => {
    await renderDetail({
      ...base,
      photoUrls: ["https://example.com/1.jpg", "https://example.com/2.jpg"],
    });
    expect(screen.queryByRole("button", { name: "閉じる" })).toBeNull();
    await fireEvent.press(screen.getByLabelText("あやねさんの写真 2 を大きく見る"));
    expect(screen.getByText("2 / 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "次の写真" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "前の写真" }));
    expect(screen.getByText("1 / 2")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByText("1 / 2")).toBeNull();
  });

  it("写真は、大きい画面でもスマホの幅の画面と同じ大きさで横に並べる（設計判断 187）", async () => {
    const photoUrls = ["https://example.com/1.jpg", "https://example.com/2.jpg"];
    const photoWidth = () =>
      StyleSheet.flatten(
        screen.getByLabelText("あやねさんの写真 1 を大きく見る").props.style as ViewStyle,
      )?.width;
    await renderDetail({ ...base, photoUrls });
    expect(photoWidth()).toBe(Math.round(390 * 0.8));

    mockWindow.width = 1024;
    await renderDetail({ ...base, photoUrls });
    expect(photoWidth()).toBe(Math.round(SCREEN_MAX_WIDTH * 0.8));
  });

  it("「私らしくない」は、自分のAIの発言だけに出し、残した発言には残したことを出す（設計判断 251）", async () => {
    const { onVoiceRequest } = await renderDetail({ ...base, voicedTurns: [4] });
    expect(
      screen.queryByRole("button", { name: VOICE_REQUEST_TEXT.openLabel("発言1") }),
    ).toBeNull();
    expect(screen.getByText(VOICE_REQUEST_TEXT.saved)).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: VOICE_REQUEST_TEXT.openLabel("発言2") }),
    );
    await fireEvent.changeText(screen.getByLabelText(VOICE_REQUEST_TEXT.label), "くだけて話して");
    await fireEvent.press(screen.getByRole("button", { name: VOICE_REQUEST_TEXT.submit }));
    expect(onVoiceRequest).toHaveBeenCalledWith(2, "くだけて話して");
  });
});

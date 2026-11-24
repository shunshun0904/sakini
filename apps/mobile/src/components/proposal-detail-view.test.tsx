import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import type { ProposalDetail } from "@/lib/proposals";
import { ProposalDetailView } from "./proposal-detail-view";

const base: ProposalDetail = {
  id: "p1",
  counterpartId: "u2",
  name: "あやね",
  age: 30,
  area: "東京都",
  interests: [
    { value: "travel", label: "旅行", common: true },
    { value: "gourmet", label: "グルメ・カフェ", common: false },
  ],
  personaText: "都内で働いています。",
  reasons: ["休日の過ごし方が近い"],
  messages: Array.from({ length: 8 }, (_, i) => ({
    turn: i + 1,
    speaker: i % 2 === 0 ? ("a" as const) : ("b" as const),
    content: `発言${i + 1}`,
  })),
  mySide: "b",
  labels: { a: "あやねさんのAI", b: "あなたのAI" },
  view: "awaiting_you",
  expiresAt: "2026-11-27T00:00:00Z",
  matchId: null,
  photoUrls: [],
  myName: "ゆうた",
  myPhotoUrl: null,
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderDetail(
  data: ProposalDetail,
  {
    onReport = jest.fn(async () => undefined),
    onBlock = jest.fn(async () => undefined),
  }: { onReport?: jest.Mock; onBlock?: jest.Mock } = {},
) {
  const onOpenChat = jest.fn();
  await render(
    <ProposalDetailView
      data={data}
      onReport={onReport}
      onBlock={onBlock}
      onOpenChat={onOpenChat}
    />,
  );
  return { onReport, onBlock, onOpenChat };
}

describe("ProposalDetailView", () => {
  it("名前・共通の趣味・会話からの理由・自己紹介を出し、会話は4件まで見せて続きを開ける", async () => {
    await renderDetail(base);
    expect(screen.getByRole("header", { name: "あやね　30歳" })).toBeTruthy();
    expect(screen.getByLabelText("旅行（共通）")).toBeTruthy();
    expect(screen.getByText("休日の過ごし方が近い")).toBeTruthy();
    expect(screen.getByText("都内で働いています。")).toBeTruthy();
    expect(screen.getByText("発言4")).toBeTruthy();
    expect(screen.queryByText("発言5")).toBeNull();
    await fireEvent.press(screen.getByText("続きを読む（残り4件）"));
    expect(screen.getByText("発言8")).toBeTruthy();
    expect(screen.getByText("会話の続きを閉じる")).toBeTruthy();
  });

  it("いいねした後は、相手の返事を待っていることだけを伝える（見送られたかは出さない）", async () => {
    await renderDetail({ ...base, view: "awaiting_partner" });
    expect(screen.getByText("いいねしました！")).toBeTruthy();
    expect(screen.getByText(/あやねさんの返事を待っています/)).toBeTruthy();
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

  it("通報は理由を書くまで送れず、送るとブロックも一緒にする（外すこともできる）", async () => {
    const { onReport } = await renderDetail(base);
    await fireEvent.press(screen.getByText("通報する"));
    const submit = () => screen.getAllByText("通報する").at(-1)!;
    await fireEvent.press(submit());
    expect(onReport).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("あやねさんを通報する理由"), "  不快な発言  ");
    await fireEvent.press(submit());
    expect(onReport).toHaveBeenCalledWith("不快な発言", true);
    expect(
      screen.getByText("通報を受け付け、ブロックしました。運営が内容を確認します。"),
    ).toBeTruthy();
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
});

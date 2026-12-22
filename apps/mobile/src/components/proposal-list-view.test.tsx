import { fireEvent, render, screen } from "@testing-library/react-native";
import { AUTO_MATCHING_TEXT, PROPOSAL_LIST_TEXT, TALK_TEXT } from "@sakini/shared";
import type { ProposalItem, ProposalList } from "@/lib/proposals";
import { ProposalListView } from "./proposal-list-view";

const waiting: ProposalItem = {
  id: "p1",
  name: "あやね",
  age: 30,
  area: "東京都",
  interests: ["旅行", "グルメ・カフェ"],
  highlight: "休日の過ごし方が近い",
  compatibility: 83,
  expiresAt: "2026-11-27T00:00:00Z",
  view: "awaiting_you",
  talk: "ended",
  talking: null,
  section: "waiting",
  note: "回答期限：11月27日（金）9:00",
  matchId: null,
  photoUrl: null,
};

/** AI どうしが話している途中（判定の理由と相性の目安は、会話が終わるまで出ない。設計判断 197） */
const talking: ProposalItem = {
  ...waiting,
  id: "p4",
  name: "みお",
  highlight: null,
  compatibility: null,
  talk: "talking",
  talking: { day: 1, days: 3, next: "次は20時ごろに届きます。" },
  section: "talking",
  note: TALK_TEXT.likesFromShort("2026-11-25T21:00:00Z"),
};

const empty: ProposalList = {
  phase: "live",
  autoMatching: true,
  waiting: [],
  talking: [],
  liked: [],
  past: [],
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderList(data: ProposalList) {
  const onOpen = jest.fn();
  await render(<ProposalListView data={data} onOpen={onOpen} />);
  return { onOpen };
}

describe("ProposalListView", () => {
  it("会話が終わって返事を待っているお相手は大きなカードで、趣味・AIの感想・回答期限を出し、押すと開く", async () => {
    const { onOpen } = await renderList({ ...empty, waiting: [waiting] });
    expect(screen.getByText(PROPOSAL_LIST_TEXT.sections.waiting)).toBeTruthy();
    expect(screen.getByText("旅行")).toBeTruthy();
    expect(screen.getByText(`✦ ${TALK_TEXT.impressionTitle}`)).toBeTruthy();
    expect(screen.getByText("休日の過ごし方が近い")).toBeTruthy();
    expect(screen.getByText("相性 83%")).toBeTruthy();
    expect(screen.getByText("回答期限：11月27日（金）9:00")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: "あやねさん 30歳 東京都 回答期限：11月27日（金）9:00" }),
    );
    expect(onOpen).toHaveBeenCalledWith(waiting);
  });

  it("前の流れのお相手は、理由の見出しを「AIどうしの会話から」にする", async () => {
    await renderList({ ...empty, waiting: [{ ...waiting, talk: "legacy" }] });
    expect(screen.getByText("✦ AIどうしの会話から")).toBeTruthy();
  });

  it("AI どうしが話している途中のお相手は別の区分に出し、何日目かと、いいねを受け付け始める時刻を出す（設計判断 197）", async () => {
    const { onOpen } = await renderList({ ...empty, talking: [talking] });
    expect(screen.getByText(PROPOSAL_LIST_TEXT.sections.talking)).toBeTruthy();
    expect(screen.queryByText(PROPOSAL_LIST_TEXT.sections.waiting)).toBeNull();
    expect(screen.getByText(TALK_TEXT.progress(1, 3))).toBeTruthy();
    // 続きの届くころ（設計判断 242）
    expect(screen.getByText("次は20時ごろに届きます。")).toBeTruthy();
    expect(screen.getByText(TALK_TEXT.likesFromShort("2026-11-25T21:00:00Z"))).toBeTruthy();
    // 相性の目安と判定の理由は、会話が終わってから
    expect(screen.queryByText(/相性/)).toBeNull();
    expect(screen.queryByText(/AIの感想/)).toBeNull();
    await fireEvent.press(
      screen.getByRole("button", {
        name: /^みおさん 30歳 東京都 AIどうしが話しています（1日目／全3日）/,
      }),
    );
    expect(onOpen).toHaveBeenCalledWith(talking);
  });

  it("会話の途中にいいねしたお相手は、返事を待っていることを出す", async () => {
    await renderList({
      ...empty,
      talking: [{ ...talking, view: "awaiting_partner", note: PROPOSAL_LIST_TEXT.liked }],
    });
    expect(screen.getByText(PROPOSAL_LIST_TEXT.liked)).toBeTruthy();
  });

  it("会話が終わっていいねしたお相手は、返事を待っている区分に出す（設計判断 244）", async () => {
    const note = PROPOSAL_LIST_TEXT.likedUntil("2026-11-27T00:00:00Z");
    await renderList({
      ...empty,
      liked: [{ ...waiting, view: "awaiting_partner", section: "liked", note }],
    });
    expect(screen.getByText(PROPOSAL_LIST_TEXT.sections.liked)).toBeTruthy();
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.queryByText(PROPOSAL_LIST_TEXT.sections.past)).toBeNull();
  });

  it("これまでのお相手には、状態のラベルを出す", async () => {
    const { onOpen } = await renderList({
      ...empty,
      past: [
        { ...waiting, id: "p2", name: "けんた", view: "matched", matchId: "m2", section: "past" },
        { ...waiting, id: "p3", name: "そうた", view: "expired", section: "past" },
      ],
    });
    expect(screen.getByText(PROPOSAL_LIST_TEXT.sections.past)).toBeTruthy();
    expect(screen.getByText("本マッチング")).toBeTruthy();
    expect(screen.getByText("期限切れ")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "そうたさん 期限切れ" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "p3", view: "expired" }));
  });

  it("お相手がいなければ、段階と毎晩の自動のAIマッチングの設定に合わせて案内する", async () => {
    await renderList({ ...empty, phase: "prelaunch" });
    expect(screen.getByText(/β版の公開から、あなたのAIがお相手と話し始めます/)).toBeTruthy();
    await renderList(empty);
    expect(screen.getByText(/毎晩、あなたのAIが新しいお相手を選んで話し始めます/)).toBeTruthy();
    await renderList({ ...empty, autoMatching: false });
    expect(screen.getByText(new RegExp(AUTO_MATCHING_TEXT.homeBody))).toBeTruthy();
  });
});

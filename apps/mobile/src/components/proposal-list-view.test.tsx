import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ProposalItem, ProposalList } from "@/lib/proposals";
import { ProposalListView } from "./proposal-list-view";

const fresh: ProposalItem = {
  id: "p1",
  name: "あやね",
  age: 30,
  area: "東京都",
  interests: ["旅行", "グルメ・カフェ"],
  highlight: "休日の過ごし方が近い",
  compatibility: 83,
  expiresAt: "2026-11-27T00:00:00Z",
  view: "awaiting_you",
  matchId: null,
  photoUrl: null,
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderList(data: ProposalList) {
  const onOpen = jest.fn();
  await render(<ProposalListView data={data} onOpen={onOpen} />);
  return { onOpen };
}

describe("ProposalListView", () => {
  it("新着は大きなカードで、趣味・会話からの理由・回答期限を出し、押すと開く", async () => {
    const { onOpen } = await renderList({ phase: "beta", fresh: [fresh], past: [] });
    expect(screen.getByText("新しいAIマッチング")).toBeTruthy();
    expect(screen.getByText("旅行")).toBeTruthy();
    expect(screen.getByText("休日の過ごし方が近い")).toBeTruthy();
    expect(screen.getByText("相性 83%")).toBeTruthy();
    expect(screen.getByText("回答期限：2026/11/27 9:00")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "あやねさん 30歳 東京都" }));
    expect(onOpen).toHaveBeenCalledWith(fresh);
  });

  it("相性がないお相手（以前の提案など）には、％を出さない", async () => {
    await renderList({ phase: "beta", fresh: [{ ...fresh, compatibility: null }], past: [] });
    expect(screen.queryByText(/相性/)).toBeNull();
  });

  it("これまでのお相手には、状態のラベルを出す", async () => {
    const { onOpen } = await renderList({
      phase: "live",
      fresh: [],
      past: [
        { ...fresh, id: "p2", name: "けんた", view: "matched", matchId: "m2" },
        { ...fresh, id: "p3", name: "そうた", view: "expired" },
      ],
    });
    expect(screen.getByText("これまでのお相手")).toBeTruthy();
    expect(screen.getByText("本マッチング")).toBeTruthy();
    expect(screen.getByText("期限切れ")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "そうたさん 期限切れ" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "p3", view: "expired" }));
  });

  it("お相手がいなければ、段階に合わせて案内する", async () => {
    await renderList({ phase: "prelaunch", fresh: [], past: [] });
    expect(screen.getByText(/β版の公開から、あなたのAIがお相手と話し始めます/)).toBeTruthy();
  });
});

import { fireEvent, render, screen } from "@testing-library/react-native";
import { PATHS } from "@sakini/shared";
import type { HomeData } from "@/lib/home";
import { HomeView } from "./home-view";

const base: HomeData = {
  greeting: "こんばんは",
  name: "ゆうた",
  step: { kind: "home" },
  phase: "beta",
  paused: false,
  summary: { awaitingYou: 2, newMatches: 1, talks: 3, unread: 4 },
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderHome(data: HomeData) {
  const onOpenWeb = jest.fn();
  const onSignOut = jest.fn();
  await render(<HomeView data={data} onOpenWeb={onOpenWeb} onSignOut={onSignOut} />);
  return { onOpenWeb, onSignOut };
}

describe("HomeView", () => {
  it("登録が済んでいれば、あいさつと件数を出し、Web で見るボタンでホームを開く", async () => {
    const { onOpenWeb } = await renderHome(base);
    expect(screen.getByText("こんばんは、ゆうたさん")).toBeTruthy();
    expect(screen.getByText("AIが先に話しておきました")).toBeTruthy();
    expect(screen.getByText("2人")).toBeTruthy();
    expect(screen.getByText("未読 4件")).toBeTruthy();
    await fireEvent.press(screen.getByText("Web で見る"));
    expect(onOpenWeb).toHaveBeenCalledWith(PATHS.home);
  });

  it("登録の途中なら、次の手続きと「Web で続ける」を出す", async () => {
    const { onOpenWeb } = await renderHome({
      ...base,
      name: null,
      summary: null,
      step: {
        kind: "continue_on_web",
        path: PATHS.profile,
        title: "プロフィール質問票",
        description: "あなたのAIを作るための質問に答えてください。",
      },
    });
    expect(screen.getByText("登録の続きをお願いします")).toBeTruthy();
    expect(screen.getByText("プロフィール質問票")).toBeTruthy();
    // 名前を登録する前は、あいさつだけ（「あなたさん」にしない）
    expect(screen.getByText("こんばんは")).toBeTruthy();
    expect(screen.queryByText("Web で見る")).toBeNull();
    await fireEvent.press(screen.getByText("Web で続ける"));
    expect(onOpenWeb).toHaveBeenCalledWith(PATHS.profile);
  });

  it("事前登録の間は件数を出さず、β版から始まることを知らせる", async () => {
    await renderHome({
      ...base,
      phase: "prelaunch",
      summary: { ...base.summary!, awaitingYou: 0 },
    });
    expect(screen.getByText("事前登録ありがとうございます")).toBeTruthy();
    expect(screen.getByText("β版の公開から、あなたのAIがお相手と話し始めます")).toBeTruthy();
    expect(screen.queryByText("AIマッチング")).toBeNull();
  });

  it("お休み中なら、そのことを知らせる", async () => {
    await renderHome({ ...base, paused: true });
    expect(screen.getByText("お相手探しはお休み中です")).toBeTruthy();
  });

  it("年齢確認の審査中は、メールで知らせることを伝える", async () => {
    await renderHome({ ...base, summary: null, step: { kind: "reviewing" } });
    expect(screen.getByText("年齢確認を審査しています")).toBeTruthy();
    expect(screen.getByText("もう少しで始まります")).toBeTruthy();
  });

  it("ログアウトを押すと、ログアウトする", async () => {
    const { onSignOut } = await renderHome(base);
    await fireEvent.press(screen.getByText("ログアウト"));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

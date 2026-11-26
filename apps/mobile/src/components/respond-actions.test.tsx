import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ProposalRespondResponse } from "@sakini/shared";
import { LIKED_MS, RespondActions } from "./respond-actions";

// 端末の「動きを減らす」（テストごとに切り替える。既定はオフ）
const mockReduced = jest.fn(() => false);
jest.mock("@/lib/reduced-motion", () => ({ useReducedMotion: () => mockReduced() }));

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderActions(result: ProposalRespondResponse | Error) {
  const onRespond = jest.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const onDone = jest.fn();
  const onOpenChat = jest.fn();
  await render(
    <RespondActions
      counterpartName="あやね"
      counterpartPhotoUrl={null}
      myName="ゆうた"
      myPhotoUrl={null}
      expiresLabel="2026/11/27 9:00"
      onRespond={onRespond}
      onDone={onDone}
      onOpenChat={onOpenChat}
    />,
  );
  return { onRespond, onDone, onOpenChat };
}

describe("RespondActions", () => {
  afterEach(() => mockReduced.mockReturnValue(false));

  it("いいねは、本人らしさを選んでから送る。双方がいいねなら本マッチングの画面を出し、メッセージへ移れる", async () => {
    const { onRespond, onDone, onOpenChat } = await renderActions({
      status: "accepted",
      matchId: "m1",
    });
    expect(screen.getByText("回答期限：2026/11/27 9:00")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "いいね" }));
    // 粒が飛び散るのを見せてから、評価を聞く画面を出す
    expect(await screen.findByText("いいねを送る前に")).toBeTruthy();

    await fireEvent.press(screen.getByText("いいねを送る"));
    expect(onRespond).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("radio", { name: "4：わりと自分らしい" }));
    await fireEvent.press(screen.getByText("いいねを送る"));
    expect(onRespond).toHaveBeenCalledWith("accepted", 4);
    expect(screen.getByText("本マッチングしました！")).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("メッセージを送る"));
    expect(onOpenChat).toHaveBeenCalledWith("m1");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("本マッチングの画面は「あとで」で閉じられる", async () => {
    const { onDone, onOpenChat } = await renderActions({ status: "accepted", matchId: "m1" });
    await fireEvent.press(screen.getByRole("button", { name: "いいね" }));
    await fireEvent.press(await screen.findByRole("radio", { name: "5：とても自分らしい" }));
    await fireEvent.press(screen.getByText("いいねを送る"));
    await fireEvent.press(screen.getByText("あとで"));
    expect(onOpenChat).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("見送るも本人らしさを付けて送り、終わったら画面を読み直す", async () => {
    const { onRespond, onDone } = await renderActions({ status: "declined", matchId: null });
    await fireEvent.press(screen.getByText("見送る"));
    expect(screen.getByText("見送る前に")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "2：あまり自分らしくない" }));
    await fireEvent.press(screen.getAllByText("見送る").at(-1)!);
    expect(onRespond).toHaveBeenCalledWith("declined", 2);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("本マッチングしました！")).toBeNull();
  });

  it("送れなかったら理由を出し、期限切れなら知らせて読み直す", async () => {
    const failed = await renderActions(new Error("network"));
    await fireEvent.press(screen.getByRole("button", { name: "いいね" }));
    await fireEvent.press(await screen.findByRole("radio", { name: "5：とても自分らしい" }));
    await fireEvent.press(screen.getByText("いいねを送る"));
    expect(screen.getByText("送れませんでした。もう一度お試しください。")).toBeTruthy();
    expect(failed.onDone).not.toHaveBeenCalled();
  });

  it("期限が過ぎていたら知らせて、画面を読み直す", async () => {
    const { onDone } = await renderActions({ status: "expired", matchId: null });
    await fireEvent.press(screen.getByRole("button", { name: "いいね" }));
    await fireEvent.press(await screen.findByRole("radio", { name: "3：どちらとも言えない" }));
    await fireEvent.press(screen.getByText("いいねを送る"));
    expect(screen.getByText("回答の期限を過ぎていました。")).toBeTruthy();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("いいねを送って本マッチングでなければ、ハートを見せてから画面を読み直す", async () => {
    const { onDone } = await renderActions({ status: "accepted", matchId: null });
    await fireEvent.press(screen.getByRole("button", { name: "いいね" }));
    await fireEvent.press(await screen.findByRole("radio", { name: "4：わりと自分らしい" }));
    await fireEvent.press(screen.getByText("いいねを送る"));

    expect(screen.getByLabelText("いいねを送りました")).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), { timeout: LIKED_MS + 1000 });
    expect(screen.queryByLabelText("いいねを送りました")).toBeNull();
    expect(screen.queryByText("本マッチングしました！")).toBeNull();
  });

  it("端末で動きを減らしているなら、待たずに評価の画面を出し、送ったらすぐに読み直す", async () => {
    mockReduced.mockReturnValue(true);
    const { onDone } = await renderActions({ status: "accepted", matchId: null });
    await fireEvent.press(screen.getByRole("button", { name: "いいね" }));
    expect(screen.getByText("いいねを送る前に")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "4：わりと自分らしい" }));
    await fireEvent.press(screen.getByText("いいねを送る"));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("いいねを送りました")).toBeNull();
  });
});

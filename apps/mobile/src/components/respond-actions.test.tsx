import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { TALK_TEXT, type ProposalRespondResponse, type TalkStatus } from "@sakini/shared";
import { LIKED_MS, LIKES_RECHECK_MS, RespondActions } from "./respond-actions";

// 端末の「動きを減らす」（テストごとに切り替える。既定はオフ）
const mockReduced = jest.fn(() => false);
jest.mock("@/lib/reduced-motion", () => ({ useReducedMotion: () => mockReduced() }));

/** 回答の期限（11月27日（金）9:00） */
const EXPIRES_AT = "2026-11-27T00:00:00Z";
/** 数晩の会話で、いいねを受け付け始める時刻（2晩目の朝。11月26日（木）6:00） */
const LIKES_FROM = "2026-11-25T21:00:00Z";

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderActions(
  result: ProposalRespondResponse | Error,
  {
    talk = "legacy",
    likesFrom = null,
    expiresAt = EXPIRES_AT,
  }: { talk?: TalkStatus; likesFrom?: string | null; expiresAt?: string } = {},
) {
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
      talk={talk}
      likesFrom={likesFrom}
      expiresAt={expiresAt}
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
    expect(screen.getByText("回答期限：11月27日（金）9:00")).toBeTruthy();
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

  describe("AIどうしの数晩の会話（設計判断 197）", () => {
    afterEach(() => jest.useRealTimers());

    it("いいねを受け付け始める時刻までは押せず、時刻を出す。見送るはいつでもできる", async () => {
      jest.useFakeTimers({ now: new Date("2026-11-25T12:00:00Z") });
      const { onRespond } = await renderActions(
        { status: "declined", matchId: null },
        { talk: "talking", likesFrom: LIKES_FROM },
      );
      const like = screen.getByRole("button", { name: "いいね" });
      expect(like).toBeDisabled();
      expect(screen.getByText("「いいね」は11月26日（木）6:00から")).toBeTruthy();

      // 押しても、評価を聞く画面は出ない（粒が飛び散るのを待つ間も過ぎてから確かめる）
      await fireEvent.press(like);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(screen.queryByText("いいねを送る前に")).toBeNull();

      await fireEvent.press(screen.getByText("見送る"));
      await fireEvent.press(screen.getByRole("radio", { name: "3：どちらとも言えない" }));
      await fireEvent.press(screen.getAllByText("見送る").at(-1)!);
      expect(onRespond).toHaveBeenCalledWith("declined", 3);
    });

    it("画面を開いたまま受け付け始める時刻を過ぎたら、押せるようになる（長い待ちは区切って確かめ直す）", async () => {
      // 受け付け始める90秒前に開く
      jest.useFakeTimers({ now: new Date(Date.parse(LIKES_FROM) - 90_000) });
      await renderActions(
        { status: "accepted", matchId: null },
        { talk: "talking", likesFrom: LIKES_FROM },
      );
      expect(screen.getByRole("button", { name: "いいね" })).toBeDisabled();

      // 1回目の確かめ直し（上限の間隔）では、まだ受け付けていない
      await act(async () => {
        jest.advanceTimersByTime(LIKES_RECHECK_MS);
      });
      expect(screen.getByRole("button", { name: "いいね" })).toBeDisabled();

      // 時刻を過ぎたら押せる。文言も、会話の途中でもいいねできる、に変わる
      await act(async () => {
        jest.advanceTimersByTime(31_000);
      });
      expect(screen.getByRole("button", { name: "いいね" })).toBeEnabled();
      expect(screen.getByText(TALK_TEXT.likesOpenDuringTalk)).toBeTruthy();
      expect(screen.queryByText("「いいね」は11月26日（木）6:00から")).toBeNull();
    });

    it("受け付け始めたあとの会話の途中は、期限ではなく、途中でもいいねできることを出す", async () => {
      jest.useFakeTimers({ now: new Date("2026-11-26T03:00:00Z") });
      await renderActions(
        { status: "accepted", matchId: null },
        { talk: "talking", likesFrom: LIKES_FROM },
      );
      expect(screen.getByRole("button", { name: "いいね" })).toBeEnabled();
      expect(screen.getByText(TALK_TEXT.likesOpenDuringTalk)).toBeTruthy();
      expect(screen.queryByText(/回答期限/)).toBeNull();
    });

    it("会話が終わったら、回答の期限を出す", async () => {
      jest.useFakeTimers({ now: new Date("2026-11-28T03:00:00Z") });
      await renderActions(
        { status: "accepted", matchId: null },
        { talk: "ended", likesFrom: LIKES_FROM, expiresAt: "2026-11-30T12:00:00Z" },
      );
      expect(screen.getByRole("button", { name: "いいね" })).toBeEnabled();
      expect(screen.getByText("回答期限：11月30日（月）21:00")).toBeTruthy();
    });
  });
});

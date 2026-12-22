import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import {
  DISCOVER_TEXT,
  SAFETY_TEXT,
  type DiscoverItem,
  type DiscoverQuery,
  type DiscoverResponse,
  type PickItem,
} from "@sakini/shared";
import { DiscoverView } from "./discover-view";
import type { ReportInput } from "./safety-actions";

const PREVIEW = "data:image/jpeg;base64,AAAA";

const hina: DiscoverItem = {
  userId: "u-hina",
  displayName: "ひな",
  age: 29,
  prefecture: "東京都",
  intro: "ひなさんの代わりに話すAIです。…",
  interests: ["旅行", "グルメ・カフェ"],
  priorities: ["家族", "仕事"],
  marriageIntent: "2〜3年以内に結婚したい",
  photo: PREVIEW,
  picked: false,
};

const mio: DiscoverItem = {
  ...hina,
  userId: "u-mio",
  displayName: "みお",
  age: null,
  prefecture: null,
  intro: null,
  interests: [],
  priorities: [],
  marriageIntent: null,
  photo: null,
};

const ready: DiscoverResponse = {
  state: "ready",
  items: [hina, mio],
  nextPage: null,
  dailyPicks: 1,
  picksLeft: 1,
  bonusPicks: 0,
  maxBonusPicks: 7,
};

const queued: PickItem = {
  id: "pick-1",
  displayName: "さき",
  age: 31,
  prefecture: "大阪府",
  photo: PREVIEW,
  status: "queued",
  createdAt: "2026-11-26T10:00:00Z",
  proposalId: null,
};

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderDiscover({
  data = ready,
  picks = [],
  query = {},
  loading = false,
  error = null,
  onPick = jest.fn<Promise<void>, [DiscoverItem]>(async () => undefined),
  onHide = jest.fn<Promise<void>, [DiscoverItem]>(async () => undefined),
}: {
  data?: DiscoverResponse;
  picks?: PickItem[];
  query?: DiscoverQuery;
  loading?: boolean;
  error?: string | null;
  onPick?: jest.Mock<Promise<void>, [DiscoverItem]>;
  onHide?: jest.Mock<Promise<void>, [DiscoverItem]>;
} = {}) {
  const handlers = {
    onApply: jest.fn(),
    onMore: jest.fn(),
    onPick,
    onHide,
    onUnhide: jest.fn<Promise<void>, [DiscoverItem]>(async () => undefined),
    onReport: jest.fn<Promise<void>, [DiscoverItem, ReportInput]>(async () => undefined),
    onBlock: jest.fn<Promise<void>, [DiscoverItem]>(async () => undefined),
    onOpenSettings: jest.fn(),
    onOpenProposal: jest.fn(),
  };
  await render(
    <DiscoverView
      data={data}
      picks={picks}
      query={query}
      loading={loading}
      error={error}
      {...handlers}
    />,
  );
  return handlers;
}

const card = (userId: string) => within(screen.getByTestId(`discover-card-${userId}`));

describe("DiscoverView", () => {
  it("一覧：今日選べる人数・ぼかした写真・名前・年齢・居住地・紹介文・趣味などを出す", async () => {
    await renderDiscover();
    expect(screen.getByText("今日あと1人選べます")).toBeTruthy();
    expect(screen.getByText(DISCOVER_TEXT.photoNote)).toBeTruthy();

    const first = card("u-hina");
    expect(first.getByText("東京都")).toBeTruthy();
    expect(first.getByText("ひなさんの代わりに話すAIです。…")).toBeTruthy();
    expect(first.getByText("旅行")).toBeTruthy();
    expect(first.getByText("大切にしていること：家族・仕事")).toBeTruthy();
    expect(first.getByText("結婚：2〜3年以内に結婚したい")).toBeTruthy();
    // 写真は、ぼかした写し（data URL）を、画面でさらにぼかす。名前を出すので、読み上げでは飛ばす
    const hidden = { includeHiddenElements: true };
    const photo = first.getByTestId("discover-photo", hidden);
    expect(photo.props.source).toEqual({ uri: PREVIEW });
    expect(photo.props.blurRadius).toBeGreaterThan(0);
    expect(first.queryByTestId("discover-photo")).toBeNull();

    // 写真・年齢・居住地などがない人は、名前の頭文字と「写真はまだありません」
    const second = card("u-mio");
    expect(second.queryByTestId("discover-photo", hidden)).toBeNull();
    expect(second.getByText("み", hidden)).toBeTruthy();
    expect(second.getByText("写真はまだありません")).toBeTruthy();
    expect(second.queryByText(/歳/)).toBeNull();
    expect(second.queryByText(/大切にしていること/)).toBeNull();
  });

  it("選ぶ：確かめてから選ぶ。やめることもできる", async () => {
    const { onPick } = await renderDiscover();
    const first = card("u-hina");
    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.pick }));
    expect(first.getByText(DISCOVER_TEXT.confirm("ひな"))).toBeTruthy();
    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.cancel }));
    expect(first.queryByText(DISCOVER_TEXT.confirm("ひな"))).toBeNull();
    expect(onPick).not.toHaveBeenCalled();

    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.pick }));
    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.confirmSubmit }));
    expect(onPick).toHaveBeenCalledWith(hina);
    expect(first.queryByText(DISCOVER_TEXT.confirm("ひな"))).toBeNull();
  });

  it("選べなかったら、理由を出す（API の文言、通信の失敗はその旨）", async () => {
    const onPick = jest
      .fn<Promise<void>, [DiscoverItem]>()
      .mockRejectedValueOnce(new ApiError("conflict", "このお相手は選んであります。", 409))
      .mockRejectedValueOnce(new TypeError("Network request failed"));
    await renderDiscover({ onPick });
    const first = card("u-hina");
    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.pick }));
    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.confirmSubmit }));
    expect(await first.findByText("このお相手は選んであります。")).toBeTruthy();

    await fireEvent.press(first.getByRole("button", { name: DISCOVER_TEXT.confirmSubmit }));
    expect(await first.findByText(/選べませんでした/)).toBeTruthy();
  });

  it("ログインボーナス：たまっていなければ、何も書かない（たまり方はヘルプ。設計判断 256）", async () => {
    await renderDiscover();
    expect(screen.queryByText(/ログインボーナス/)).toBeNull();
    expect(screen.getByRole("link", { name: "さがすについて、くわしく" })).toBeTruthy();
  });

  it("ログインボーナス：今日の人数を使い切っても、ボーナスが残っていれば選べる（設計判断 123）", async () => {
    await renderDiscover({ data: { ...ready, picksLeft: 0, bonusPicks: 2 } });
    expect(screen.getByText(DISCOVER_TEXT.bonusOnly(2))).toBeTruthy();
    expect(screen.getByText(DISCOVER_TEXT.bonusLeft(2))).toBeTruthy();
    expect(
      card("u-mio").getByRole("button", { name: DISCOVER_TEXT.pick }).props.accessibilityState,
    ).toMatchObject({ disabled: false });
  });

  it("ログインボーナス：開いたときにたまったら知らせる", async () => {
    await render(
      <DiscoverView
        data={ready}
        picks={[]}
        query={{}}
        loading={false}
        error={null}
        bonusGranted={{ granted: true, bonusPicks: 3, maxBonusPicks: 7 }}
        onApply={jest.fn()}
        onMore={jest.fn()}
        onPick={jest.fn()}
        onHide={jest.fn()}
        onUnhide={jest.fn()}
        onReport={jest.fn()}
        onBlock={jest.fn()}
        onOpenSettings={jest.fn()}
        onOpenProposal={jest.fn()}
      />,
    );
    expect(screen.getByText(DISCOVER_TEXT.bonusGranted(3))).toBeTruthy();
    // さがすの画面では、さがすへ進むボタンは出さない
    expect(screen.queryByRole("button", { name: DISCOVER_TEXT.openDiscover })).toBeNull();
  });

  it("選んだ人には「AIが話す予定です」と出し、今日選べる人数に達したら選べない", async () => {
    await renderDiscover({
      data: { ...ready, picksLeft: 0, items: [{ ...hina, picked: true }, mio] },
    });
    expect(screen.getByText(DISCOVER_TEXT.noPicksLeft)).toBeTruthy();
    expect(card("u-hina").getByText(`✦ ${DISCOVER_TEXT.picked}`)).toBeTruthy();
    expect(card("u-hina").queryByRole("button", { name: DISCOVER_TEXT.pick })).toBeNull();
    expect(
      card("u-mio").getByRole("button", { name: DISCOVER_TEXT.pick }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it("絞り込む：年齢と居住地を選んで送る。「指定なし」「どこでも」の条件は送らない", async () => {
    const { onApply } = await renderDiscover();
    await fireEvent.press(screen.getByRole("button", { name: DISCOVER_TEXT.filter }));
    expect(onApply).toHaveBeenLastCalledWith({});

    await fireEvent.press(
      screen.getByRole("button", { name: `年齢（下）：${DISCOVER_TEXT.anyAge}` }),
    );
    await fireEvent.press(screen.getByRole("radio", { name: "25歳から" }));
    await fireEvent.press(
      screen.getByRole("button", { name: `年齢（上）：${DISCOVER_TEXT.anyAge}` }),
    );
    await fireEvent.press(screen.getByRole("radio", { name: "35歳まで" }));
    await fireEvent.press(screen.getByRole("button", { name: "居住地：どこでも" }));
    await fireEvent.press(screen.getByRole("radio", { name: "東京都" }));
    await fireEvent.press(screen.getByRole("button", { name: DISCOVER_TEXT.filter }));
    expect(onApply).toHaveBeenLastCalledWith({ minAge: 25, maxAge: 35, prefecture: "13" });
  });

  it("絞り込む：いまの絞り込みを最初に出す（開き直したとき）", async () => {
    await renderDiscover({ query: { minAge: 30, prefecture: "27" } });
    expect(screen.getByRole("button", { name: "年齢（下）：30歳から" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: `年齢（上）：${DISCOVER_TEXT.anyAge}` }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "居住地：大阪府" })).toBeTruthy();
  });

  it("続きがあれば「もっと見る」。読み込めなかったら理由を出す。条件に合う人がいなければ案内する", async () => {
    const { onMore } = await renderDiscover({
      data: { ...ready, nextPage: 1 },
      error: "読み込めませんでした。",
    });
    await fireEvent.press(screen.getByRole("button", { name: DISCOVER_TEXT.more }));
    expect(onMore).toHaveBeenCalled();
    expect(screen.getByText("読み込めませんでした。")).toBeTruthy();

    await render(
      <DiscoverView
        data={{ ...ready, items: [] }}
        picks={[]}
        query={{}}
        loading={false}
        error={null}
        onApply={jest.fn()}
        onMore={jest.fn()}
        onPick={jest.fn()}
        onHide={jest.fn()}
        onUnhide={jest.fn()}
        onReport={jest.fn()}
        onBlock={jest.fn()}
        onOpenSettings={jest.fn()}
        onOpenProposal={jest.fn()}
      />,
    );
    expect(screen.getByText(DISCOVER_TEXT.empty)).toBeTruthy();
    expect(screen.queryByRole("button", { name: DISCOVER_TEXT.more })).toBeNull();
  });

  it("非表示にする：確かめずにすぐ非表示にし、カードを畳んで「元に戻す」を出す（設計判断 182）", async () => {
    const { onHide, onUnhide } = await renderDiscover();
    await fireEvent.press(card("u-hina").getByRole("button", { name: DISCOVER_TEXT.hide }));
    expect(onHide).toHaveBeenCalledWith(hina);
    expect(card("u-hina").getByText(DISCOVER_TEXT.hidden("ひな"))).toBeTruthy();
    // 畳んだカードには、写真・紹介文・選ぶボタンを出さない
    expect(card("u-hina").queryByText("ひなさんの代わりに話すAIです。…")).toBeNull();
    expect(card("u-hina").queryByRole("button", { name: DISCOVER_TEXT.pick })).toBeNull();
    // ほかの人のカードはそのまま
    expect(card("u-mio").getByRole("button", { name: DISCOVER_TEXT.pick })).toBeTruthy();

    await fireEvent.press(card("u-hina").getByRole("button", { name: DISCOVER_TEXT.undoHide }));
    expect(onUnhide).toHaveBeenCalledWith(hina);
    expect(card("u-hina").getByText("ひなさんの代わりに話すAIです。…")).toBeTruthy();
  });

  it("非表示にできなかったら理由を出し、カードはそのまま", async () => {
    await renderDiscover({
      onHide: jest.fn<Promise<void>, [DiscoverItem]>(async () => {
        throw new ApiError(
          "not_found",
          "この方は、いまは非表示にできません。一覧を更新してください。",
          404,
        );
      }),
    });
    await fireEvent.press(card("u-hina").getByRole("button", { name: DISCOVER_TEXT.hide }));
    expect(
      card("u-hina").getByText("この方は、いまは非表示にできません。一覧を更新してください。"),
    ).toBeTruthy();
    expect(card("u-hina").getByRole("button", { name: DISCOVER_TEXT.pick })).toBeTruthy();
  });

  it("ブロック：さがすの文言で確かめ、ブロックしたらカードを畳む（元に戻すは出さない）", async () => {
    const { onBlock } = await renderDiscover();
    await fireEvent.press(card("u-hina").getByRole("button", { name: SAFETY_TEXT.block }));
    expect(card("u-hina").getByText(SAFETY_TEXT.blockConfirm.discover("ひな"))).toBeTruthy();
    await fireEvent.press(
      card("u-hina").getAllByRole("button", { name: SAFETY_TEXT.block }).at(-1)!,
    );
    expect(onBlock).toHaveBeenCalledWith(hina);
    expect(card("u-hina").getByText(DISCOVER_TEXT.blocked("ひな"))).toBeTruthy();
    expect(card("u-hina").queryByRole("button", { name: DISCOVER_TEXT.undoHide })).toBeNull();
  });

  it("通報：一緒にブロックすればカードを畳む。ブロックを外せば、通報の受付と非表示の操作を残す", async () => {
    const { onReport } = await renderDiscover();
    await fireEvent.press(card("u-hina").getByRole("button", { name: SAFETY_TEXT.report }));
    await fireEvent.press(card("u-hina").getByRole("radio", { name: "18歳未満かもしれない" }));
    expect(
      card("u-hina").getByRole("checkbox", { name: SAFETY_TEXT.alsoBlock.discover }),
    ).toBeTruthy();
    await fireEvent.press(
      card("u-hina").getAllByRole("button", { name: SAFETY_TEXT.report }).at(-1)!,
    );
    expect(onReport).toHaveBeenCalledWith(hina, { category: "minor", block: true });
    expect(card("u-hina").getByText(DISCOVER_TEXT.blocked("ひな"))).toBeTruthy();

    await fireEvent.press(card("u-mio").getByRole("button", { name: SAFETY_TEXT.report }));
    await fireEvent.press(card("u-mio").getByRole("radio", { name: "暴言・嫌がらせ・性的な言動" }));
    await fireEvent.press(
      card("u-mio").getByRole("checkbox", { name: SAFETY_TEXT.alsoBlock.discover }),
    );
    await fireEvent.press(
      card("u-mio").getAllByRole("button", { name: SAFETY_TEXT.report }).at(-1)!,
    );
    expect(onReport).toHaveBeenLastCalledWith(mio, { category: "harassment", block: false });
    expect(card("u-mio").getByText(SAFETY_TEXT.reported)).toBeTruthy();
    expect(card("u-mio").getByRole("button", { name: DISCOVER_TEXT.hide })).toBeTruthy();
    expect(card("u-mio").getByRole("button", { name: DISCOVER_TEXT.pick })).toBeTruthy();
  });

  it("選んだお相手：状態を出し、AIマッチングしたらお相手の画面へ進める", async () => {
    const { onOpenProposal } = await renderDiscover({
      picks: [
        queued,
        { ...queued, id: "pick-2", displayName: "りな", status: "skipped" },
        {
          ...queued,
          id: "pick-3",
          displayName: "あおい",
          age: null,
          status: "talked",
          proposalId: "prop-3",
        },
      ],
    });
    expect(screen.getByText(DISCOVER_TEXT.picksTitle)).toBeTruthy();
    expect(screen.getByText("さき　31歳")).toBeTruthy();
    expect(screen.getAllByText(DISCOVER_TEXT.pickStatus.queued).length).toBeGreaterThan(0);
    expect(screen.getByText(DISCOVER_TEXT.pickStatus.skipped)).toBeTruthy();
    await fireEvent.press(screen.getByRole("link", { name: `あおい　${DISCOVER_TEXT.matched}` }));
    expect(onOpenProposal).toHaveBeenCalledWith("prop-3");
  });

  it("まだ選んだお相手がいなければ、その旨を出す", async () => {
    await renderDiscover();
    expect(screen.getByText(DISCOVER_TEXT.picksEmpty)).toBeTruthy();
  });

  it("さがすに出ていない・お休み中は、理由と設定への道を出す", async () => {
    const { onOpenSettings } = await renderDiscover({
      data: { ...ready, state: "not_listed", items: [] },
      picks: [queued],
    });
    expect(screen.getByText(DISCOVER_TEXT.states.not_listed)).toBeTruthy();
    expect(screen.queryByRole("button", { name: DISCOVER_TEXT.filter })).toBeNull();
    // それまでに選んだお相手は見られる
    expect(screen.getByText("さき　31歳")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "設定を開く" }));
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it("一覧の準備中・事前登録のあいだは、案内だけを出す（設定への道は出さない）", async () => {
    await renderDiscover({ data: { ...ready, state: "preparing", items: [] } });
    expect(screen.getByText(DISCOVER_TEXT.states.preparing)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "設定を開く" })).toBeNull();
    expect(screen.queryByText(DISCOVER_TEXT.picksTitle)).toBeNull();

    await renderDiscover({ data: { ...ready, state: "not_started", items: [] } });
    expect(screen.getByText(DISCOVER_TEXT.states.not_started)).toBeTruthy();
  });
});

import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import { BLOCK_LIST_TEXT, type BlockListItem } from "@sakini/shared";
import { BlockListView } from "./block-list-view";

const aoi: BlockListItem = {
  userId: "u-aoi",
  displayName: "あおい",
  // 日本時間 2026/12/04 0:30
  createdAt: "2026-12-03T15:30:00Z",
};
const noName: BlockListItem = { userId: "u-none", displayName: null, createdAt: aoi.createdAt };
const haru: BlockListItem = {
  userId: "u-haru",
  displayName: "はる",
  createdAt: "2026-12-01T03:00:00Z",
};

type Action = jest.Mock<Promise<void>, [BlockListItem]>;

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderList({
  blocks = [aoi, noName],
  hides = [haru],
  onUnblock = jest.fn<Promise<void>, [BlockListItem]>(async () => undefined),
  onUnhide = jest.fn<Promise<void>, [BlockListItem]>(async () => undefined),
  onBlock = jest.fn<Promise<void>, [BlockListItem]>(async () => undefined),
}: {
  blocks?: BlockListItem[];
  hides?: BlockListItem[];
  onUnblock?: Action;
  onUnhide?: Action;
  onBlock?: Action;
} = {}) {
  await render(
    <BlockListView
      blocks={blocks}
      hides={hides}
      onUnblock={onUnblock}
      onUnhide={onUnhide}
      onBlock={onBlock}
    />,
  );
  return { onUnblock, onUnhide, onBlock };
}

const row = (testId: string) => within(screen.getByTestId(testId));

describe("BlockListView（ブロック・非表示にした人。設計判断 181）", () => {
  it("ブロックした人と非表示にした人を、名前と日付（日本時間）で出す。名前がなければ「ニックネームなし」", async () => {
    await renderList();
    expect(screen.getByText(BLOCK_LIST_TEXT.blocksTitle)).toBeTruthy();
    expect(row("block-u-aoi").getByText("あおい")).toBeTruthy();
    expect(row("block-u-aoi").getByText(BLOCK_LIST_TEXT.blockedAt("2026/12/04"))).toBeTruthy();
    expect(row("block-u-none").getByText(BLOCK_LIST_TEXT.unknownName)).toBeTruthy();
    expect(screen.getByText(BLOCK_LIST_TEXT.hidesTitle)).toBeTruthy();
    expect(row("hide-u-haru").getByText(BLOCK_LIST_TEXT.hiddenAt("2026/12/01"))).toBeTruthy();
  });

  it("いなければ、その旨を出す", async () => {
    await renderList({ blocks: [], hides: [] });
    expect(screen.getByText(BLOCK_LIST_TEXT.blocksEmpty)).toBeTruthy();
    expect(screen.getByText(BLOCK_LIST_TEXT.hidesEmpty)).toBeTruthy();
  });

  it("ブロックの解除は確かめてから行い、一覧から外す。やめれば何もしない", async () => {
    const { onUnblock } = await renderList();
    await fireEvent.press(
      row("block-u-aoi").getByRole("button", { name: BLOCK_LIST_TEXT.unblock }),
    );
    expect(screen.getByText(BLOCK_LIST_TEXT.unblockConfirm("あおい"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: BLOCK_LIST_TEXT.cancel }));
    expect(onUnblock).not.toHaveBeenCalled();
    expect(screen.queryByText(BLOCK_LIST_TEXT.unblockConfirm("あおい"))).toBeNull();

    await fireEvent.press(
      row("block-u-aoi").getByRole("button", { name: BLOCK_LIST_TEXT.unblock }),
    );
    await fireEvent.press(
      row("block-u-aoi").getAllByRole("button", { name: BLOCK_LIST_TEXT.unblock }).at(-1)!,
    );
    expect(onUnblock).toHaveBeenCalledWith(aoi);
    expect(screen.queryByTestId("block-u-aoi")).toBeNull();
    expect(screen.getByText(BLOCK_LIST_TEXT.unblocked("あおい"))).toBeTruthy();
  });

  it("非表示はすぐ表示に戻す。ブロックに替えるときは確かめ、ブロックの一覧へ移す", async () => {
    const { onUnhide, onBlock } = await renderList({
      hides: [haru, { ...haru, userId: "u-sora", displayName: "そら" }],
    });
    await fireEvent.press(row("hide-u-haru").getByRole("button", { name: BLOCK_LIST_TEXT.unhide }));
    expect(onUnhide).toHaveBeenCalledWith(haru);
    expect(screen.queryByTestId("hide-u-haru")).toBeNull();
    expect(screen.getByText(BLOCK_LIST_TEXT.unhidden("はる"))).toBeTruthy();

    await fireEvent.press(
      row("hide-u-sora").getByRole("button", { name: BLOCK_LIST_TEXT.blockHidden }),
    );
    expect(screen.getByText(BLOCK_LIST_TEXT.blockHiddenConfirm("そら"))).toBeTruthy();
    await fireEvent.press(
      row("hide-u-sora").getAllByRole("button", { name: BLOCK_LIST_TEXT.blockHidden }).at(-1)!,
    );
    expect(onBlock).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-sora" }));
    expect(screen.queryByTestId("hide-u-sora")).toBeNull();
    expect(row("block-u-sora").getByText("そら")).toBeTruthy();
    expect(screen.getByText(BLOCK_LIST_TEXT.blockedHidden("そら"))).toBeTruthy();
    expect(screen.getByText(BLOCK_LIST_TEXT.hidesEmpty)).toBeTruthy();
  });

  it("できなかったら理由を出し、一覧はそのまま", async () => {
    await renderList({
      onUnhide: jest.fn<Promise<void>, [BlockListItem]>(async () => {
        throw new ApiError("rate_limited", "回数が多すぎます。", 429);
      }),
    });
    await fireEvent.press(row("hide-u-haru").getByRole("button", { name: BLOCK_LIST_TEXT.unhide }));
    expect(screen.getByText("回数が多すぎます。")).toBeTruthy();
    expect(screen.getByTestId("hide-u-haru")).toBeTruthy();
  });
});

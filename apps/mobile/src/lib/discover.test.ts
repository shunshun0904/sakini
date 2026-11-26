import type { DiscoverItem, DiscoverResponse } from "@sakini/shared";
import { markPicked, mergeDiscoverPage } from "./discover";

function item(userId: string): DiscoverItem {
  return {
    userId,
    displayName: userId,
    age: 30,
    prefecture: "東京都",
    intro: null,
    interests: [],
    priorities: [],
    marriageIntent: null,
    photo: null,
    picked: false,
  };
}

const page0: DiscoverResponse = {
  state: "ready",
  items: [item("a"), item("b")],
  nextPage: 1,
  dailyPicks: 1,
  picksLeft: 1,
};

describe("さがすの画面の状態", () => {
  it("もっと見る：続きを足す（同じ人は2回出さない）。次のページと選べる人数は新しいほう", () => {
    const page1: DiscoverResponse = {
      ...page0,
      items: [item("b"), item("c")],
      nextPage: null,
      picksLeft: 0,
    };
    const merged = mergeDiscoverPage(page0, page1, true);
    expect(merged.items.map((i) => i.userId)).toEqual(["a", "b", "c"]);
    expect(merged.nextPage).toBeNull();
    expect(merged.picksLeft).toBe(0);
  });

  it("絞り込み：一覧を入れ替える", () => {
    const filtered: DiscoverResponse = { ...page0, items: [item("c")], nextPage: null };
    expect(mergeDiscoverPage(page0, filtered, false)).toEqual(filtered);
  });

  it("選んだあと：その人だけに選んだ印を付け、今日あと何人選べるかを写す", () => {
    const next = markPicked(page0, "b", 0);
    expect(next.picksLeft).toBe(0);
    expect(next.items.map((i) => [i.userId, i.picked])).toEqual([
      ["a", false],
      ["b", true],
    ]);
    // もとの一覧は変えない
    expect(page0.items[1]?.picked).toBe(false);
  });
});

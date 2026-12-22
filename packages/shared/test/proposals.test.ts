import { describe, expect, it } from "vitest";
import {
  COMPATIBILITY_TEXT,
  HOME_MATCHING_TEXT,
  HOME_LIKED_TEXT,
  PROPOSAL_LIST_TEXT,
  TALK_TEXT,
  compatibilityPercent,
  groupMessagesByDay,
  likesOpen,
  proposalNote,
  proposalSection,
  proposalView,
  respondNote,
  talkStatus,
  toTalkStatus,
} from "../src/proposals";

const NOW = new Date("2026-11-25T12:00:00Z");
const FUTURE = "2026-11-27T12:00:00Z";
const PAST = "2026-11-25T11:59:00Z";

describe("proposalView", () => {
  it("マッチが成立していれば、状態にかかわらず matched", () => {
    expect(proposalView({ status: "accepted", expiresAt: PAST, matchId: "m1" }, NOW)).toBe(
      "matched",
    );
  });

  it("マッチングが終了していれば ended", () => {
    expect(
      proposalView(
        { status: "accepted", expiresAt: FUTURE, matchId: "m1", matchStatus: "closed" },
        NOW,
      ),
    ).toBe("ended");
  });

  it("未回答は期限までは回答待ち、過ぎたら期限切れ", () => {
    expect(proposalView({ status: "pending", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "awaiting_you",
    );
    expect(proposalView({ status: "pending", expiresAt: PAST, matchId: null }, NOW)).toBe(
      "expired",
    );
  });

  it("「会ってみたい」と答えた後は、相手の回答を見せず期限まで待つ", () => {
    expect(proposalView({ status: "accepted", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "awaiting_partner",
    );
    expect(proposalView({ status: "accepted", expiresAt: PAST, matchId: null }, NOW)).toBe(
      "not_matched",
    );
  });

  it("数晩の会話の途中は、期限の見込みを過ぎていても期限切れにしない（設計判断 197）", () => {
    expect(
      proposalView({ status: "pending", expiresAt: PAST, matchId: null, talking: true }, NOW),
    ).toBe("awaiting_you");
    expect(
      proposalView({ status: "accepted", expiresAt: PAST, matchId: null, talking: true }, NOW),
    ).toBe("awaiting_partner");
    expect(
      proposalView({ status: "pending", expiresAt: PAST, matchId: null, talking: false }, NOW),
    ).toBe("expired");
  });

  it("見送りと期限切れはそのまま", () => {
    expect(proposalView({ status: "declined", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "declined",
    );
    expect(proposalView({ status: "expired", expiresAt: FUTURE, matchId: null }, NOW)).toBe(
      "expired",
    );
  });
});

describe("compatibilityPercent", () => {
  it("判定の点数の平均（0〜1）を整数の％にする", () => {
    expect(compatibilityPercent(0.825)).toBe(83);
    expect(compatibilityPercent(0.75)).toBe(75);
    expect(compatibilityPercent("0.650")).toBe(65); // numeric が文字列で返るとき
    expect(COMPATIBILITY_TEXT.label(83)).toBe("相性 83%");
  });

  it("値がない・数でないときは null（％を出さない）", () => {
    expect(compatibilityPercent(null)).toBeNull();
    expect(compatibilityPercent(undefined)).toBeNull();
    expect(compatibilityPercent("")).toBeNull();
    expect(compatibilityPercent("abc")).toBeNull();
  });

  it("0〜1 の外は端にそろえる", () => {
    expect(compatibilityPercent(1.2)).toBe(100);
    expect(compatibilityPercent(-0.1)).toBe(0);
  });
});

describe("talkStatus・toTalkStatus（数晩の会話の状態。設計判断 197）", () => {
  it("見せ始めた時刻がなければ前の流れ", () => {
    expect(talkStatus({ opensAt: null, talkEndsAt: null }, NOW)).toBe("legacy");
  });

  it("会話が終わる時刻がない・まだ来ていなければ会話の途中、過ぎたら終わり", () => {
    expect(talkStatus({ opensAt: PAST, talkEndsAt: null }, NOW)).toBe("talking");
    expect(talkStatus({ opensAt: PAST, talkEndsAt: FUTURE }, NOW)).toBe("talking");
    expect(talkStatus({ opensAt: PAST, talkEndsAt: PAST }, NOW)).toBe("ended");
    expect(talkStatus({ opensAt: PAST, talkEndsAt: NOW.toISOString() }, NOW)).toBe("ended");
  });

  it("DB の値を読む（知らない値は前の流れ）", () => {
    expect(toTalkStatus("talking")).toBe("talking");
    expect(toTalkStatus("ended")).toBe("ended");
    expect(toTalkStatus("legacy")).toBe("legacy");
    expect(toTalkStatus("unknown")).toBe("legacy");
    expect(toTalkStatus(null)).toBe("legacy");
  });
});

describe("likesOpen・respondNote（いいねの解禁と返事の案内）", () => {
  it("likes_from を過ぎたら受け付ける（前の流れはいつでも）", () => {
    expect(likesOpen(null, NOW)).toBe(true);
    expect(likesOpen(undefined, NOW)).toBe(true);
    expect(likesOpen(PAST, NOW)).toBe(true);
    expect(likesOpen(NOW.toISOString(), NOW)).toBe(true);
    expect(likesOpen(FUTURE, NOW)).toBe(false);
  });

  it("受け付ける前は解禁の時刻、会話の途中は途中でもできること、終わったら期限を出す", () => {
    // FUTURE（2026-11-27T12:00:00Z）は日本時間の11月27日（金）21:00
    expect(respondNote({ talk: "talking", likesFrom: FUTURE, expiresAt: FUTURE }, NOW)).toBe(
      "「いいね」は11月27日（金）21:00から",
    );
    expect(respondNote({ talk: "talking", likesFrom: PAST, expiresAt: FUTURE }, NOW)).toBe(
      TALK_TEXT.likesOpenDuringTalk,
    );
    expect(respondNote({ talk: "ended", likesFrom: PAST, expiresAt: FUTURE }, NOW)).toBe(
      "回答期限：11月27日（金）21:00",
    );
    expect(respondNote({ talk: "legacy", likesFrom: null, expiresAt: FUTURE }, NOW)).toBe(
      "回答期限：11月27日（金）21:00",
    );
  });

  it("会話の途中の文言（日数が分からなければ書かない）", () => {
    expect(TALK_TEXT.progress(2, 3)).toBe("AIどうしが話しています（2日目／全3日）");
    expect(TALK_TEXT.progress(null, 3)).toBe("AIどうしが話しています");
    expect(TALK_TEXT.likesFrom("2026-12-06T21:00:00Z")).toBe(
      "「いいね」は12月7日（月）6:00からできます。",
    );
  });
});

describe("groupMessagesByDay", () => {
  it("何日目ごとに、発言の順にまとめる（日がなければ1日目）", () => {
    const groups = groupMessagesByDay([
      { turn: 7, day: 2 },
      { turn: 2, day: 1 },
      { turn: 1, day: 1 },
      { turn: 8, day: 2 },
      { turn: 13, day: 3 },
    ]);
    expect(groups.map((g) => [g.day, g.messages.map((m) => m.turn)])).toEqual([
      [1, [1, 2]],
      [2, [7, 8]],
      [3, [13]],
    ]);
    expect(groupMessagesByDay([{ turn: 1 }, { turn: 2, day: null }])).toEqual([
      { day: 1, messages: [{ turn: 1 }, { turn: 2, day: null }] },
    ]);
  });
});

describe("proposalSection・proposalNote（お相手の一覧の分け方。設計判断 197）", () => {
  it("会話の途中は、返事の前もいいねしたあとも「AIどうしが話しています」", () => {
    expect(proposalSection("awaiting_you", "talking")).toBe("talking");
    expect(proposalSection("awaiting_partner", "talking")).toBe("talking");
  });

  it("会話が終わって返事を待っている・前の流れの返事待ちは waiting、ほかは past", () => {
    expect(proposalSection("awaiting_you", "ended")).toBe("waiting");
    expect(proposalSection("awaiting_you", "legacy")).toBe("waiting");
    // いいねして、お相手の返事を待っている（「これまで」に混ぜない。設計判断 244）
    expect(proposalSection("awaiting_partner", "ended")).toBe("liked");
    expect(proposalSection("awaiting_partner", "legacy")).toBe("liked");
    expect(proposalSection("matched", "talking")).toBe("past");
    expect(proposalSection("declined", "talking")).toBe("past");
    expect(proposalSection("expired", "ended")).toBe("past");
  });

  it("カードの下は、いいねしたあとは返事待ち、それ以外は返事の案内", () => {
    expect(
      proposalNote(
        { view: "awaiting_partner", talk: "talking", likesFrom: PAST, expiresAt: FUTURE },
        NOW,
      ),
    ).toBe(PROPOSAL_LIST_TEXT.liked);
    expect(
      proposalNote(
        { view: "awaiting_partner", talk: "ended", likesFrom: PAST, expiresAt: FUTURE },
        NOW,
      ),
    ).toBe("いいねしました。お相手の返事を待っています（11月27日（金）21:00まで）。");
    expect(HOME_LIKED_TEXT.row("talking", FUTURE)).toContain("まだ続いています");
    expect(HOME_LIKED_TEXT.row("ended", FUTURE)).toBe("お相手の返事の期限：11月27日（金）21:00");
    expect(
      proposalNote(
        { view: "awaiting_you", talk: "talking", likesFrom: FUTURE, expiresAt: FUTURE },
        NOW,
      ),
    ).toBe("「いいね」は11月27日（金）21:00から");
    expect(
      proposalNote(
        { view: "awaiting_you", talk: "ended", likesFrom: PAST, expiresAt: FUTURE },
        NOW,
      ),
    ).toBe("回答期限：11月27日（金）21:00");
  });

  it("一覧の文言（事前登録の間・自動を止めているとき・判定の理由の見出し）", () => {
    expect(PROPOSAL_LIST_TEXT.emptyNext({ prelaunch: true, autoMatching: true })).toContain(
      "β版の公開から",
    );
    expect(PROPOSAL_LIST_TEXT.emptyNext({ prelaunch: false, autoMatching: true })).toContain(
      "毎晩",
    );
    expect(PROPOSAL_LIST_TEXT.emptyNext({ prelaunch: false, autoMatching: false })).toContain(
      "さがすで選んだ",
    );
    expect(PROPOSAL_LIST_TEXT.highlight("legacy")).toBe("AIどうしの会話から");
    expect(PROPOSAL_LIST_TEXT.highlight("ended")).toBe(TALK_TEXT.impressionTitle);
  });
});

describe("HOME_MATCHING_TEXT.headline（ホームの見出し）", () => {
  const base = { awaitingYou: 0, talking: false, prelaunch: false, autoMatching: true };
  it("返事を待っているお相手がいれば、会話の途中か終わったかで変える", () => {
    expect(HOME_MATCHING_TEXT.headline({ ...base, awaitingYou: 2, talking: true })).toBe(
      "AIがお相手と話しています",
    );
    expect(HOME_MATCHING_TEXT.headline({ ...base, awaitingYou: 1 })).toBe(
      "AIが先に話しておきました",
    );
  });

  it("いなければ、事前登録の間・自動を使っているか・止めているか", () => {
    expect(HOME_MATCHING_TEXT.headline({ ...base, prelaunch: true })).toBe(
      "事前登録ありがとうございます",
    );
    expect(HOME_MATCHING_TEXT.headline(base)).toBe("今夜もAIがお相手を選びます");
    expect(HOME_MATCHING_TEXT.headline({ ...base, autoMatching: false })).toBe(
      "さがすで、お相手を選べます",
    );
  });
});

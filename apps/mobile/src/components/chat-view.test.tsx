import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { StyleSheet, type ViewStyle } from "react-native";
import {
  END_MATCH_TEXT,
  MESSAGE_CAUTION_NOTES,
  type ChatMessage,
  type MembershipPlanMonths,
} from "@sakini/shared";
import type { ChatData } from "@/lib/messages";
import { SCREEN_MAX_WIDTH, space } from "@/theme";
import { ChatView, type MembershipOffer } from "./chat-view";

// 画面の大きさ（大きい画面のテストだけ替え、テストのたびにスマホの幅へ戻す）
const mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}));
afterEach(() => {
  mockWindow.width = 390;
});

/** 左右の余白（左右だけの指定がなければ、四方の余白） */
function paddingOf(element: { props: { style?: unknown } } | null): ViewStyle["padding"] {
  const style = StyleSheet.flatten(element?.props.style as ViewStyle) ?? {};
  return style.paddingHorizontal ?? style.padding;
}

const base: ChatData = {
  matchId: "m1",
  counterpartId: "u2",
  name: "あやね",
  photoUrl: null,
  proposalId: "p1",
  topics: ["休日の過ごし方が近い"],
  messages: [],
  closed: false,
  locked: false,
  lockedUnread: 0,
  myName: "ゆうた",
  askFeedback: false,
};

function message(
  id: string,
  sender: string,
  body: string,
  createdAt: string,
  hiddenAt: string | null = null,
  caution: ChatMessage["caution"] = null,
): ChatMessage {
  return { id, sender_id: sender, body, created_at: createdAt, hidden_at: hiddenAt, caution };
}

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderChat(
  data: ChatData,
  messages: ChatMessage[] = [],
  onSend: jest.Mock = jest.fn(async () => null),
) {
  const handlers = {
    onBack: jest.fn(),
    onOpenProfile: jest.fn(),
    onSend,
    onReport: jest.fn(async () => undefined),
    onBlock: jest.fn(async () => undefined),
    onEndMatch: jest.fn(async () => undefined),
    onSendFeedback: jest.fn(async () => undefined),
  };
  await render(<ChatView data={data} me="u1" messages={messages} {...handlers} />);
  return handlers;
}

describe("ChatView", () => {
  it("本マッチングのあとの一言：選んでひとこと添えて送れ、送ったらお礼に変わる（設計判断 94）", async () => {
    const { onSendFeedback } = await renderChat({ ...base, askFeedback: true });
    expect(screen.getByText("AIどうしの会話は、お相手を選ぶのに役立ちましたか？")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "わりと役立った" }));
    await fireEvent.changeText(
      screen.getByLabelText("よければ、ひとこと（任意）"),
      "話題が分かって話しやすかった",
    );
    await fireEvent.press(screen.getByRole("button", { name: "送る" }));
    expect(onSendFeedback).toHaveBeenCalledWith(4, "話題が分かって話しやすかった");
    expect(screen.getByText("ありがとうございました")).toBeTruthy();
  });

  it("本マッチングのあとの一言は「答えない」も送り、カードを閉じる。聞かないときは出さない", async () => {
    const { onSendFeedback } = await renderChat({ ...base, askFeedback: true });
    await fireEvent.press(screen.getByRole("button", { name: "答えない" }));
    expect(onSendFeedback).toHaveBeenCalledWith(null, "");
    expect(screen.queryByText("AIどうしの会話は、お相手を選ぶのに役立ちましたか？")).toBeNull();

    await renderChat(base);
    expect(screen.queryByText("ひとことアンケート")).toBeNull();
  });

  it("まだメッセージがなければ、話題のヒントと最初のメッセージの例を出し、押すと入力欄に入る", async () => {
    const { onSend } = await renderChat(base);
    expect(screen.getByText("あやねさんと本マッチングしました！")).toBeTruthy();
    expect(screen.getByText("・休日の過ごし方が近い")).toBeTruthy();
    await fireEvent.press(screen.getByText(/はじめまして、ゆうたです！/));
    expect(screen.getByLabelText("メッセージを入力").props.value).toContain(
      "はじめまして、ゆうたです！",
    );
    await fireEvent.press(screen.getByRole("button", { name: "送信" }));
    expect(onSend).toHaveBeenCalledWith(expect.stringContaining("はじめまして、ゆうたです！"));
  });

  it("送ると入力欄を空にし、送れなければ理由を出して入力を残す", async () => {
    const onSend = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("続けて送信しています。少し時間をおいてから送ってください。");
    await renderChat(base, [], onSend);
    const input = () => screen.getByLabelText("メッセージを入力");
    await fireEvent.changeText(input(), "  こんにちは  ");
    await fireEvent.press(screen.getByRole("button", { name: "送信" }));
    expect(onSend).toHaveBeenLastCalledWith("こんにちは");
    expect(input().props.value).toBe("");

    await fireEvent.changeText(input(), "もう一通");
    await fireEvent.press(screen.getByRole("button", { name: "送信" }));
    expect(
      screen.getByText("続けて送信しています。少し時間をおいてから送ってください。"),
    ).toBeTruthy();
    expect(input().props.value).toBe("もう一通");
  });

  it("やり取りは日付で区切り、運営が非表示にしたものもそのまま出す", async () => {
    await renderChat(base, [
      message("a", "u1", "こんにちは", "2026-11-23T10:00:00Z"),
      message(
        "b",
        "u2",
        "このメッセージは運営が非表示にしました",
        "2026-11-24T01:00:00Z",
        "2026-11-24T02:00:00Z",
      ),
    ]);
    expect(screen.getByText("11月23日(月)")).toBeTruthy();
    expect(screen.getByText("11月24日(火)")).toBeTruthy();
    expect(screen.getByLabelText("あなた：こんにちは")).toBeTruthy();
    expect(
      screen.getByLabelText("あやねさん：このメッセージは運営が非表示にしました"),
    ).toBeTruthy();
  });

  it("鍵の画面では、有料会員が必要なことと届いている件数だけを出し、申し込みや入力欄は出さない", async () => {
    await renderChat({ ...base, locked: true, lockedUnread: 2 });
    expect(screen.getByText("あやねさんからメッセージが2件届いています")).toBeTruthy();
    expect(
      screen.getByText("メッセージを読む・送るには、有料会員への登録が必要です。"),
    ).toBeTruthy();
    // 料金・申し込み・Web への案内は出さない（ストアの決まり。設計判断 71）
    expect(screen.queryByText(/円|申し込|料金|ブラウザ|Web/)).toBeNull();
    expect(screen.queryByLabelText("メッセージを入力")).toBeNull();
  });

  /** 鍵の画面の申し込み（選んだプランは、呼ぶ側の画面が覚える） */
  function LockedChat({
    plans,
    onBuy,
  }: {
    plans: MembershipOffer["plans"];
    onBuy: (months: MembershipPlanMonths) => void;
  }) {
    const [months, setMonths] = useState<MembershipPlanMonths>(plans[0]?.months ?? 1);
    return (
      <ChatView
        data={{ ...base, locked: true }}
        me="u1"
        messages={[]}
        onBack={jest.fn()}
        onOpenProfile={null}
        onSend={jest.fn(async () => null)}
        onReport={jest.fn(async () => undefined)}
        onBlock={jest.fn(async () => undefined)}
        onEndMatch={jest.fn(async () => undefined)}
        onSendFeedback={jest.fn(async () => undefined)}
        membership={{
          plans,
          selectedMonths: months,
          onSelect: setMonths,
          busy: false,
          message: "購入を確かめられませんでした。",
          onBuy: () => onBuy(months),
        }}
      />
    );
  }

  it("鍵の画面に、Google Play の定期購入の申し込みだけを出す（設計判断 106）", async () => {
    const onBuy = jest.fn();
    await render(<LockedChat plans={[{ months: 1, price: "￥2,980" }]} onBuy={onBuy} />);
    expect(screen.getByText(/Google Play の定期購入です/)).toBeTruthy();
    // 月額だけのときは、プランを選ぶ欄を出さない
    expect(screen.queryByText(/か月のプランも選べます/)).toBeNull();
    // 押すと、すぐには買わず、最終確認（特定商取引法 第12条の6。設計判断 110）で内容を見せる
    await fireEvent.press(screen.getByText("有料会員になる（月額 ￥2,980）"));
    expect(onBuy).not.toHaveBeenCalled();
    expect(screen.getByText("お申し込み内容の最終確認")).toBeTruthy();
    expect(
      screen.getByText("月額 ￥2,980（税込）。解約するまで、1か月ごとにかかります。"),
    ).toBeTruthy();
    expect(screen.getByText(/Google Play の「定期購入」から、いつでも解約できます/)).toBeTruthy();
    expect(screen.getByText(/48時間以内/)).toBeTruthy();

    // 戻ると、申し込みのボタンに戻る
    await fireEvent.press(screen.getByRole("button", { name: "申し込まずに戻る" }));
    expect(screen.queryByText("お申し込み内容の最終確認")).toBeNull();

    await fireEvent.press(screen.getByText("有料会員になる（月額 ￥2,980）"));
    await fireEvent.press(
      screen.getByRole("button", { name: "この内容で申し込む（Google Play の購入へ）" }),
    );
    expect(onBuy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("購入を確かめられませんでした。")).toBeTruthy();
    // Web の料金や申し込みへの案内は出さない（設計判断 71）
    expect(screen.queryByText(/ブラウザ|Web/)).toBeNull();
  });

  it("3・6・12か月のプランがあれば選べ、選んだプランの内容を見せてから申し込む（設計判断 131）", async () => {
    const onBuy = jest.fn();
    await render(
      <LockedChat
        plans={[
          { months: 1, price: "￥2,980" },
          { months: 6, price: "￥14,280" },
          { months: 12, price: "￥23,760" },
        ]}
        onBuy={onBuy}
      />,
    );
    expect(screen.getByText(/6・12か月のプランも選べます/)).toBeTruthy();
    await fireEvent.press(screen.getByText("有料会員になる（月額 ￥2,980）"));

    // はじめは月額。選ぶと、そのプランの期間・総額・返金の決まりに切り替わる
    expect(screen.getByRole("radio", { name: /1か月プラン/, checked: true })).toBeTruthy();
    expect(screen.getByText("￥23,760（1か月あたり 1,980円）")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: /12か月プラン/ }));
    expect(screen.getByRole("radio", { name: /12か月プラン/, checked: true })).toBeTruthy();
    expect(
      screen.getByText(
        "12か月 ￥23,760（税込・1か月あたり 1,980円）。12か月分をまとめてお支払いいただき、解約するまで、12か月ごとに同じ額がかかります。",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/期間の途中で退会したときは、ご請求により/)).toBeTruthy();

    await fireEvent.press(
      screen.getByRole("button", { name: "この内容で申し込む（Google Play の購入へ）" }),
    );
    expect(onBuy).toHaveBeenCalledWith(12);
  });

  it("終了した本マッチングでは送れないことを伝え、入力欄を出さない", async () => {
    await renderChat({ ...base, closed: true }, [
      message("a", "u2", "こんにちは", "2026-11-24T01:00:00Z"),
    ]);
    expect(screen.getByText("この本マッチングは終了しました")).toBeTruthy();
    expect(screen.queryByLabelText("メッセージを入力")).toBeNull();
  });

  it("お相手から届いた、お金・投資の話や外部への誘導を含むメッセージには注意を出す（自分が送ったものには出さない）", async () => {
    await renderChat(base, [
      message("a", "u2", "副業の話があります", "2026-11-24T01:00:00Z", null, "money"),
      message("b", "u1", "LINE教えて", "2026-11-24T01:01:00Z", null, "external"),
    ]);
    expect(screen.getByText(MESSAGE_CAUTION_NOTES.money)).toBeTruthy();
    expect(screen.queryByText(MESSAGE_CAUTION_NOTES.external)).toBeNull();
  });

  it("メニューからプロフィールを開き、通報できる（終了したマッチではブロックは出さない）", async () => {
    const handlers = await renderChat({ ...base, closed: true });
    await fireEvent.press(screen.getByRole("button", { name: "メニュー" }));
    await fireEvent.press(screen.getByText("プロフィールとAIどうしの会話を見る"));
    expect(handlers.onOpenProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByText("通報する")).toBeTruthy();
    expect(screen.queryByText("ブロックする")).toBeNull();
  });

  it("メニューから、確かめてから本マッチングを終えられる。終わったあとは出さない", async () => {
    const { onEndMatch } = await renderChat(base);
    await fireEvent.press(screen.getByRole("button", { name: "メニュー" }));
    await fireEvent.press(screen.getByText("本マッチングを終える"));
    expect(screen.getByText(END_MATCH_TEXT.confirm("あやね"))).toBeTruthy();
    expect(screen.getByText(END_MATCH_TEXT.note)).toBeTruthy();
    // やめると何もしない
    await fireEvent.press(screen.getByRole("button", { name: "やめる" }));
    expect(onEndMatch).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("本マッチングを終える"));
    await fireEvent.press(screen.getByRole("button", { name: "終える" }));
    expect(onEndMatch).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("本マッチングを終えました。")).toBeTruthy();
  });

  it("終えられなかったら理由を出す。終わった本マッチングでは出さない", async () => {
    const handlers = await renderChat(base);
    handlers.onEndMatch.mockRejectedValueOnce(new Error("network"));
    await fireEvent.press(screen.getByRole("button", { name: "メニュー" }));
    await fireEvent.press(screen.getByText("本マッチングを終える"));
    await fireEvent.press(screen.getByRole("button", { name: "終える" }));
    expect(await screen.findByText(END_MATCH_TEXT.failed)).toBeTruthy();

    await renderChat({ ...base, closed: true });
    await fireEvent.press(screen.getByRole("button", { name: "メニュー" }));
    expect(screen.queryByText("本マッチングを終える")).toBeNull();
    expect(screen.getByText("通報する")).toBeTruthy();
  });

  it("大きい画面では、上のバーと入力欄の中身をスマホの幅で中央に置く（地は画面いっぱい。設計判断 187）", async () => {
    await renderChat(base);
    const header = () => screen.getByRole("button", { name: "メッセージ一覧へ戻る" }).parent;
    const composer = () => screen.getByLabelText("メッセージを入力").parent;
    expect(paddingOf(header())).toBe(space.sm);
    expect(paddingOf(composer())).toBe(space.md);

    mockWindow.width = 1024;
    await renderChat(base);
    const side = (1024 - SCREEN_MAX_WIDTH) / 2;
    expect(paddingOf(header())).toBe(space.sm + side);
    expect(paddingOf(composer())).toBe(space.md + side);
  });
});

import { fireEvent, render, screen } from "@testing-library/react-native";
import type { MatchItem } from "@/lib/messages";
import { MessageListView } from "./message-list-view";

const NOW = new Date("2026-11-24T03:00:00Z"); // 日本時間 11/24 12:00

const talk: MatchItem = {
  id: "m1",
  counterpartId: "u2",
  name: "あやね",
  photoUrl: null,
  closed: false,
  lastMessage: "また話しましょう",
  lastMessageAt: "2026-11-24T01:00:00Z",
  createdAt: "2026-11-20T00:00:00Z",
  unread: 2,
};

describe("MessageListView", () => {
  it("新しい本マッチングとやりとりを出し、押すとやり取りを開く", async () => {
    const onOpen = jest.fn();
    await render(
      <MessageListView
        data={{
          fresh: [{ ...talk, id: "m0", name: "けんた", lastMessage: null, lastMessageAt: null }],
          talks: [talk],
        }}
        onOpen={onOpen}
        now={NOW}
      />,
    );
    expect(screen.getByText("新しい本マッチング")).toBeTruthy();
    expect(screen.getByText("また話しましょう")).toBeTruthy();
    expect(screen.getByText("10:00")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: "あやねさんとのメッセージ、未読2件" }),
    );
    expect(onOpen).toHaveBeenCalledWith("m1");
    await fireEvent.press(screen.getByRole("button", { name: "けんたさんとのメッセージ" }));
    expect(onOpen).toHaveBeenCalledWith("m0");
  });

  it("読む権利がないときは本文の代わりに案内を出し、終了したやり取りには印を付ける", async () => {
    await render(
      <MessageListView
        data={{
          fresh: [],
          talks: [
            { ...talk, lastMessage: null, unread: 1 },
            {
              ...talk,
              id: "m2",
              name: "そうた",
              closed: true,
              lastMessage: null,
              lastMessageAt: null,
              unread: 0,
            },
          ],
        }}
        onOpen={jest.fn()}
        now={NOW}
      />,
    );
    expect(screen.getByText("メッセージが届いています（有料会員で読めます）")).toBeTruthy();
    expect(screen.getByText("メッセージはありません")).toBeTruthy();
    expect(screen.getByRole("button", { name: "そうたさんとのメッセージ（終了）" })).toBeTruthy();
  });

  it("本マッチングがなければ案内する", async () => {
    await render(<MessageListView data={{ fresh: [], talks: [] }} onOpen={jest.fn()} />);
    expect(screen.getByText(/お互いに「いいね」すると、ここで話せます。/)).toBeTruthy();
  });
});

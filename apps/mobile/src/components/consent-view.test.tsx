import { fireEvent, render, screen } from "@testing-library/react-native";
import { CONSENT_ITEMS, LAST_LOGIN_TEXT, PATHS } from "@sakini/shared";
import { ConsentView } from "./consent-view";
import { OtherAccountNotice } from "./last-login";

async function checkAll() {
  for (const item of CONSENT_ITEMS) {
    await fireEvent.press(screen.getByRole("checkbox", { name: item.summary }));
  }
}

describe("ConsentView", () => {
  it("すべてに同意するまで送れない。同意すると招待コードを付けて送る", async () => {
    const onSubmit = jest.fn().mockResolvedValue(null);
    await render(<ConsentView isRenewal={false} onOpenPage={jest.fn()} onSubmit={onSubmit} />);
    expect(screen.getByText("はじめに、ご確認ください")).toBeTruthy();
    // LLM事業者への送信は、プライバシーポリシーの項目に含めて同意を取る（設計判断 168）
    expect(screen.getByRole("checkbox", { name: /米国のLLM事業者への送信を含む/ })).toBeTruthy();

    const button = screen.getByRole("button", { name: "同意して次へ" });
    await fireEvent.press(button);
    expect(onSubmit).not.toHaveBeenCalled();

    await checkAll();
    await fireEvent.changeText(screen.getByLabelText("招待コード（お持ちの方）"), " ABCD2345 ");
    await fireEvent.press(button);
    expect(onSubmit).toHaveBeenCalledWith("ABCD2345");
  });

  it("各項目は1行だけ出し、「くわしく」で同意の文の全文と説明を同じ画面に開く（設計判断 256）", async () => {
    await render(<ConsentView isRenewal={false} onOpenPage={jest.fn()} onSubmit={jest.fn()} />);
    const item = CONSENT_ITEMS.find((i) => i.id === "message_review")!;
    expect(screen.queryByText(item.label)).toBeNull();
    const more = screen.getByRole("button", { name: `${item.summary}について、くわしく` });
    await fireEvent.press(more);
    expect(screen.getByText(item.label)).toBeTruthy();
    expect(screen.getByText(item.description)).toBeTruthy();
    // 開いただけでは、同意したことにしない
    expect(
      screen.getByRole("checkbox", { name: item.summary }).props.accessibilityState,
    ).toMatchObject({ checked: false });
    await fireEvent.press(more);
    expect(screen.queryByText(item.description)).toBeNull();
  });

  it("招待リンクで開いたときは、招待コードが入っている（設計判断 99）", async () => {
    const onSubmit = jest.fn().mockResolvedValue(null);
    await render(
      <ConsentView
        isRenewal={false}
        initialInviteCode="ABCD2345"
        onOpenPage={jest.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByLabelText("招待コード（お持ちの方）").props.value).toBe("ABCD2345");
    await checkAll();
    await fireEvent.press(screen.getByRole("button", { name: "同意して次へ" }));
    expect(onSubmit).toHaveBeenCalledWith("ABCD2345");
  });

  it("前回と違う方法でログインしたときの注意を、見出しの下に出す（設計判断 216）", async () => {
    const onSwitchBack = jest.fn(async () => undefined);
    await render(
      <ConsentView
        isRenewal={false}
        warning={<OtherAccountNotice previous="line" onSwitchBack={onSwitchBack} />}
        onOpenPage={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
    expect(screen.getByText(LAST_LOGIN_TEXT.otherAccount("line"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: LAST_LOGIN_TEXT.switchBack("line") }));
    expect(onSwitchBack).toHaveBeenCalledTimes(1);
  });

  it("規約と プライバシーポリシーを、アプリの中のブラウザで開ける", async () => {
    const onOpenPage = jest.fn();
    await render(<ConsentView isRenewal={false} onOpenPage={onOpenPage} onSubmit={jest.fn()} />);
    await fireEvent.press(screen.getByRole("link", { name: "利用規約を読む" }));
    await fireEvent.press(screen.getByRole("link", { name: "プライバシーポリシーを読む" }));
    expect(onOpenPage.mock.calls).toEqual([[PATHS.terms], [PATHS.privacy]]);
  });

  it("招待コードの誤りは欄に、それ以外は下に出す", async () => {
    const onSubmit = jest
      .fn()
      .mockResolvedValueOnce({ inviteCode: "招待コードは英数字8文字です" })
      .mockResolvedValueOnce({ message: "保存できませんでした。" });
    await render(<ConsentView isRenewal={false} onOpenPage={jest.fn()} onSubmit={onSubmit} />);
    await checkAll();
    await fireEvent.press(screen.getByRole("button", { name: "同意して次へ" }));
    expect(await screen.findByText("招待コードは英数字8文字です")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "同意して次へ" }));
    expect(await screen.findByText("保存できませんでした。")).toBeTruthy();
  });

  it("規約の改定で同意し直すときは、招待コードの欄を出さない", async () => {
    const onSubmit = jest.fn().mockResolvedValue(null);
    await render(<ConsentView isRenewal onOpenPage={jest.fn()} onSubmit={onSubmit} />);
    expect(screen.getByText("規約が改定されました")).toBeTruthy();
    expect(screen.getByText(/今回の主な変更：/)).toBeTruthy();
    expect(screen.queryByLabelText("招待コード（お持ちの方）")).toBeNull();
    await checkAll();
    await fireEvent.press(screen.getByRole("button", { name: "同意して次へ" }));
    expect(onSubmit).toHaveBeenCalledWith("");
  });

  it("案内があれば見出しの下に出す（開いている間に規約が改定されたときなど。設計判断 175）", async () => {
    await render(
      <ConsentView
        isRenewal
        notice="規約が改定されました。内容を確かめて、もう一度同意してください。"
        onOpenPage={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
    expect(
      screen.getByText("規約が改定されました。内容を確かめて、もう一度同意してください。"),
    ).toBeTruthy();
  });
});

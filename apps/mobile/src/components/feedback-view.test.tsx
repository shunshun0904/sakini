import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import { FeedbackView } from "./feedback-view";

// RNTL 14 では render と fireEvent が非同期（await する）
describe("FeedbackView（ご意見を送る。設計判断 94）", () => {
  it("種類を選び5文字以上書くと送れ、送ったらお礼とホームへ戻るを出す", async () => {
    const onSend = jest.fn().mockResolvedValue(undefined);
    const onDone = jest.fn();
    await render(<FeedbackView onSend={onSend} onDone={onDone} />);
    const send = screen.getByRole("button", { name: "送信する" });
    expect(send.props.accessibilityState.disabled).toBe(true);

    await fireEvent.press(screen.getByRole("radio", { name: "ほしい機能" }));
    await fireEvent.changeText(screen.getByLabelText("内容"), "週末の夜にも会話してほしい");
    await fireEvent.press(screen.getByRole("button", { name: "送信する" }));
    expect(onSend).toHaveBeenCalledWith({
      source: "home",
      category: "feature",
      body: "週末の夜にも会話してほしい",
    });
    expect(screen.getByText("送信しました")).toBeTruthy();
    await fireEvent.press(screen.getByText("ホームへ戻る"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("送れなかったときは、理由を出してそのまま直せる", async () => {
    const onSend = jest
      .fn()
      .mockRejectedValue(new ApiError("rate_limited", "回数が多すぎます。", 429));
    await render(<FeedbackView onSend={onSend} onDone={jest.fn()} />);
    await fireEvent.press(screen.getByRole("radio", { name: "その他" }));
    await fireEvent.changeText(screen.getByLabelText("内容"), "これはテストです");
    await fireEvent.press(screen.getByRole("button", { name: "送信する" }));
    expect(screen.getByText("回数が多すぎます。")).toBeTruthy();
    expect(screen.queryByText("送信しました")).toBeNull();
  });
});

import { fireEvent, render, screen } from "@testing-library/react-native";
import { HOW_IT_WORKS_IMAGE_SIZE, HOW_IT_WORKS_STEPS, HOW_IT_WORKS_TEXT } from "@sakini/shared";
import { StyleSheet, type ImageStyle, type ViewStyle } from "react-native";
import { HOW_IT_WORKS_LINK_NOTE, HowItWorksLink, HowItWorksView } from "./how-it-works-view";

// RNTL 14 では render と fireEvent が非同期（await する）
describe("HowItWorksView（マッチングまでの流れ。設計判断 221）", () => {
  it("Web のトップと同じ5段を、絵と段の名前・見出し・説明で出す", async () => {
    await render(<HowItWorksView onDone={jest.fn()} />);
    expect(screen.getByRole("header", { name: HOW_IT_WORKS_TEXT.title })).toBeTruthy();
    expect(screen.getByText(HOW_IT_WORKS_TEXT.lead)).toBeTruthy();
    expect(screen.getAllByRole("image")).toHaveLength(HOW_IT_WORKS_STEPS.length);
    for (const step of HOW_IT_WORKS_STEPS) {
      expect(screen.getByText(step.label)).toBeTruthy();
      expect(screen.getByRole("header", { name: step.title })).toBeTruthy();
      expect(screen.getByText(step.body)).toBeTruthy();
      // 絵の中身は読み上げに渡し、絵は Web と同じ縦横の比の枠いっぱいに出す。require した画像は元の大きさが
      // 既定の高さになるので、絵の幅と高さはどちらも枠に合わせ、比は枠で決める（縦長に切り取られないように）
      const image = screen.getByRole("image", { name: step.alt });
      expect(StyleSheet.flatten(image.props.style as ImageStyle)).toMatchObject({
        width: "100%",
        height: "100%",
      });
      expect(StyleSheet.flatten(image.parent?.props.style as ViewStyle)).toMatchObject({
        width: "100%",
        aspectRatio: HOW_IT_WORKS_IMAGE_SIZE.width / HOW_IT_WORKS_IMAGE_SIZE.height,
      });
    }
  });

  it("いちばん下のボタンで、登録・ログインの画面へ戻る", async () => {
    const onDone = jest.fn();
    await render(<HowItWorksView onDone={onDone} />);
    await fireEvent.press(screen.getByRole("button", { name: "登録・ログインへ" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("HowItWorksLink（ログインの画面の入口。設計判断 221）", () => {
  it("押すと開き、読み上げでは名前と説明だけを伝える（小さな絵は読まない）", async () => {
    const onPress = jest.fn();
    await render(<HowItWorksLink onPress={onPress} />);
    const link = screen.getByRole("link", { name: HOW_IT_WORKS_TEXT.link });
    expect(link.props.accessibilityHint).toBe(HOW_IT_WORKS_LINK_NOTE);
    expect(screen.queryAllByRole("image")).toHaveLength(0);
    await fireEvent.press(link);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

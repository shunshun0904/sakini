import { fireEvent, render, screen } from "@testing-library/react-native";
import { DISCOVER_TEXT } from "@sakini/shared";
import { LoginBonusNotice } from "./login-bonus";

describe("LoginBonusNotice（設計判断 123）", () => {
  it("たまった数と上限を知らせ、ホームではさがすへ進める", async () => {
    const onOpenDiscover = jest.fn();
    // RNTL 14 では render と fireEvent が非同期（await する）
    await render(
      <LoginBonusNotice
        result={{ granted: true, bonusPicks: 2, maxBonusPicks: 7 }}
        onOpenDiscover={onOpenDiscover}
      />,
    );
    expect(screen.getByText("ログインボーナス")).toBeTruthy();
    expect(screen.getByText(DISCOVER_TEXT.bonusGranted(2, 7))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: DISCOVER_TEXT.openDiscover }));
    expect(onOpenDiscover).toHaveBeenCalled();
  });
});

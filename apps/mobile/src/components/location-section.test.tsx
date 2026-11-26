import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import type { LocationStatus } from "@sakini/shared";
import { LocationFailureError } from "@/lib/location";
import { LocationSection, type LocationActions } from "./location-section";

const OFF: LocationStatus = { enabled: false, maxDistanceKm: null, updatedAt: null };
const ON: LocationStatus = {
  enabled: true,
  maxDistanceKm: null,
  updatedAt: "2026-11-26T01:00:00Z",
};

function actionsWith(overrides: Partial<LocationActions> = {}): jest.Mocked<LocationActions> {
  return {
    start: jest.fn(async () => ON),
    refresh: jest.fn(async () => ON),
    choose: jest.fn(async (maxDistanceKm: number | null) => ({ ...ON, maxDistanceKm })),
    stop: jest.fn(async () => OFF),
    isDenied: jest.fn(async () => false),
    openSettings: jest.fn(),
    ...overrides,
  } as jest.Mocked<LocationActions>;
}

// RNTL 14 では render と fireEvent が非同期（await する）
describe("LocationSection（設計判断 118）", () => {
  it("既定はオフ。押すと、端末に許可を求める前に、使い道・取るもの・見えるもの・保存・やめ方を説明する", async () => {
    const actions = actionsWith();
    await render(<LocationSection initial={OFF} actions={actions} />);
    expect(screen.queryByText("位置情報を使う前に")).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "位置情報を使う" }));
    expect(screen.getByText("位置情報を使う前に")).toBeTruthy();
    for (const title of ["使い道", "取るもの", "お相手に見えるもの", "保存と更新", "やめ方"]) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    expect(screen.getByText(/正確な場所は送りません/)).toBeTruthy();
    // 説明を読んだだけでは、まだ許可も場所も求めない
    expect(actions.start).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "同意して位置情報を使う" }));
    expect(actions.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/位置情報を使っています/)).toBeTruthy();
  });

  it("説明を読んで「やめておく」なら、何も求めない", async () => {
    const actions = actionsWith();
    await render(<LocationSection initial={OFF} actions={actions} />);
    await fireEvent.press(screen.getByRole("button", { name: "位置情報を使う" }));
    await fireEvent.press(screen.getByRole("button", { name: "やめておく" }));
    expect(screen.queryByText("位置情報を使う前に")).toBeNull();
    expect(actions.start).not.toHaveBeenCalled();
  });

  it("端末で許可されなければ、理由と端末の設定への入口を出す", async () => {
    const actions = actionsWith({
      start: jest.fn(async () => {
        throw new LocationFailureError("denied");
      }),
    });
    await render(<LocationSection initial={OFF} actions={actions} />);
    await fireEvent.press(screen.getByRole("button", { name: "位置情報を使う" }));
    await fireEvent.press(screen.getByRole("button", { name: "同意して位置情報を使う" }));
    expect(screen.getByText(/端末で位置情報が許可されていません/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "端末の設定を開く" }));
    expect(actions.openSettings).toHaveBeenCalled();
    expect(screen.queryByText(/位置情報を使っています/)).toBeNull();
  });

  it("使っているときは、距離の条件を選べる（押した直後に切り替え、保存できなければ戻す）", async () => {
    const actions = actionsWith();
    await render(<LocationSection initial={ON} actions={actions} />);
    expect(screen.getByRole("radio", { name: "こだわらない" })).toBeChecked();

    await fireEvent.press(screen.getByRole("radio", { name: "30km以内" }));
    expect(actions.choose).toHaveBeenCalledWith(30);
    expect(screen.getByRole("radio", { name: "30km以内" })).toBeChecked();

    actions.choose.mockRejectedValueOnce(new ApiError("rate_limited", "少し時間をおいてから", 429));
    await fireEvent.press(screen.getByRole("radio", { name: "100km以内" }));
    expect(screen.getByRole("radio", { name: "30km以内" })).toBeChecked();
    expect(screen.getByText("少し時間をおいてから")).toBeTruthy();
  });

  it("今の場所に更新でき、やめると説明の前に戻る", async () => {
    const actions = actionsWith();
    await render(<LocationSection initial={ON} actions={actions} />);
    await fireEvent.press(screen.getByRole("button", { name: "今の場所に更新する" }));
    expect(actions.refresh).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByRole("button", { name: "位置情報を使うのをやめる" }));
    expect(actions.stop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "位置情報を使う" })).toBeTruthy();
  });

  it("使っているのに端末の許可が取り消されていたら、その旨と、やめ方を出す", async () => {
    const actions = actionsWith({ isDenied: jest.fn(async () => true) });
    await render(<LocationSection initial={ON} actions={actions} />);
    await waitFor(() => expect(screen.getByText(/許可が取り消されているため/)).toBeTruthy());
    expect(screen.getByRole("button", { name: "端末の設定を開く" })).toBeTruthy();
  });
});

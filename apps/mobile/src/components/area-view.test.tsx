import { fireEvent, render, screen } from "@testing-library/react-native";
import { PREFECTURES } from "@sakini/shared";
import { AreaView } from "./area-view";

const ALL = PREFECTURES.map((p) => p.code);

describe("AreaView", () => {
  it("都道府県を一覧から選んで送る", async () => {
    const onSubmit = jest.fn().mockResolvedValue(null);
    await render(<AreaView initial={null} serviceArea={ALL} onSubmit={onSubmit} />);
    // 海外にお住まいの方は対象外なので、日本国内が対象だと書く（設計判断 184）
    expect(
      screen.getByText(/^日本国内にお住まいの方なら、全国どこでもご利用いただけます。/),
    ).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "都道府県：未選択" }));
    await fireEvent.press(screen.getByRole("radio", { name: "東京都" }));
    expect(screen.getByRole("button", { name: "都道府県：東京都" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(onSubmit).toHaveBeenCalledWith("13");
  });

  it("提供エリアが一部のときは、エリアと待機リストを案内する。送れなければ理由を出す", async () => {
    const onSubmit = jest.fn().mockResolvedValue("保存できませんでした。");
    await render(<AreaView initial="27" serviceArea={["13", "14"]} onSubmit={onSubmit} />);
    expect(screen.getByText(/現在の提供エリアは東京都・神奈川県です/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "都道府県：大阪府" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(onSubmit).toHaveBeenCalledWith("27");
    expect(await screen.findByText("保存できませんでした。")).toBeTruthy();
  });
});

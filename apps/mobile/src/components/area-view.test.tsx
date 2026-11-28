import { fireEvent, render, screen } from "@testing-library/react-native";
import { PREFECTURES } from "@sakini/shared";
import { AreaView } from "./area-view";

const ALL = PREFECTURES.map((p) => p.code);

describe("AreaView", () => {
  it("都道府県を一覧から選んで送る", async () => {
    const onSubmit = jest.fn().mockResolvedValue(null);
    await render(<AreaView initial={null} serviceArea={ALL} onSubmit={onSubmit} />);
    expect(screen.getByText(/全国どこにお住まいでも/)).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "都道府県：未選択" }));
    await fireEvent.press(screen.getByRole("radio", { name: "東京都" }));
    expect(screen.getByRole("button", { name: "都道府県：東京都" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(onSubmit).toHaveBeenCalledWith("13");
  });

  it("事前登録の間は、全国で受け付けていて、β版は首都圏から始まると伝える（設計判断 142）", async () => {
    await render(
      <AreaView initial={null} serviceArea={ALL} phase="prelaunch" onSubmit={jest.fn()} />,
    );
    expect(screen.getByText(/^事前登録は全国で受け付けています。/)).toBeTruthy();
    expect(screen.getByText(/β版は首都圏（東京・神奈川・埼玉・千葉）から始めます/)).toBeTruthy();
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

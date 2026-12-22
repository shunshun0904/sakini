import { fireEvent, render, screen } from "@testing-library/react-native";
import type { OwnPhoto } from "@/lib/profile";
import { PhotoManager } from "./photo-manager";

const photo = (id: string, reviewStatus: OwnPhoto["reviewStatus"] = "pending"): OwnPhoto => ({
  id,
  storagePath: `u1/${id}.jpg`,
  reviewStatus,
  signedUrl: `https://signed/u1/${id}.jpg`,
});

function renderManager(overrides: Partial<Parameters<typeof PhotoManager>[0]> = {}) {
  const props = {
    initialPhotos: [] as OwnPhoto[],
    onPick: jest.fn().mockResolvedValue({
      status: "picked",
      image: { uri: "file:///new.jpg", width: 3000, height: 4000 },
    }),
    onUpload: jest.fn().mockResolvedValue({ ok: true, photo: photo("new") }),
    onMakeFirst: jest.fn().mockResolvedValue(true),
    onRemove: jest.fn().mockResolvedValue(true),
    onOpenSettings: jest.fn(),
    onChange: jest.fn(),
    ...overrides,
  };
  return { props, view: render(<PhotoManager {...props} />) };
}

describe("PhotoManager", () => {
  it("撮影して足すと、並びの最後に登録して一覧に出す（審査待ち）", async () => {
    const { props, view } = renderManager({ initialPhotos: [photo("a", "approved")] });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "撮影して追加する" }));
    expect(props.onPick).toHaveBeenCalledWith("camera");
    expect(props.onUpload).toHaveBeenCalledWith("file:///new.jpg", [photo("a", "approved")]);
    expect(await screen.findByLabelText("プロフィール写真 2")).toBeTruthy();
    expect(screen.getByText("審査待ち")).toBeTruthy();
    expect(props.onChange).toHaveBeenLastCalledWith([photo("a", "approved"), photo("new")]);
  });

  it("写真から選べる。やめたら何もしない", async () => {
    const { props, view } = renderManager({
      onPick: jest.fn().mockResolvedValue({ status: "canceled" }),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "写真から追加する" }));
    expect(props.onPick).toHaveBeenCalledWith("library");
    expect(props.onUpload).not.toHaveBeenCalled();
  });

  it("消す前に確かめ、消すと一覧から外す。足せなければ理由を出す", async () => {
    const { props, view } = renderManager({
      initialPhotos: [photo("a"), photo("b")],
      onUpload: jest.fn().mockResolvedValue({ ok: false, message: "写真は6枚までです。" }),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "プロフィール写真 1 を削除" }));
    expect(props.onRemove).not.toHaveBeenCalled();
    expect(screen.getByText("1枚目の写真を削除しますか？")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "やめる" }));
    expect(screen.queryByText("1枚目の写真を削除しますか？")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "プロフィール写真 1 を削除" }));
    await fireEvent.press(screen.getByRole("button", { name: "削除する" }));
    expect(props.onRemove).toHaveBeenCalledWith(photo("a"));
    expect(props.onChange).toHaveBeenLastCalledWith([photo("b")]);
    await fireEvent.press(screen.getByRole("button", { name: "撮影して追加する" }));
    expect(await screen.findByText("写真は6枚までです。")).toBeTruthy();
  });

  it("1枚目を選ぶと先頭に並べ、残りは元の順のまま。承認されなかった写真は選べない", async () => {
    const { props, view } = renderManager({
      initialPhotos: [photo("a"), photo("b", "rejected"), photo("c", "approved")],
    });
    await view;
    expect(screen.getAllByText("1枚目")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "プロフィール写真 1 を1枚目にする" })).toBeNull();
    expect(screen.queryByRole("button", { name: "プロフィール写真 2 を1枚目にする" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "プロフィール写真 3 を1枚目にする" }));
    expect(props.onMakeFirst).toHaveBeenCalledWith(photo("c", "approved"));
    expect(props.onChange).toHaveBeenLastCalledWith([
      photo("c", "approved"),
      photo("a"),
      photo("b", "rejected"),
    ]);
  });

  it("1枚目を変えられなければ、並びを変えずに理由を出す", async () => {
    const { props, view } = renderManager({
      initialPhotos: [photo("a"), photo("b")],
      onMakeFirst: jest.fn().mockResolvedValue(false),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "プロフィール写真 2 を1枚目にする" }));
    expect(
      await screen.findByText("1枚目を変えられませんでした。もう一度お試しください。"),
    ).toBeTruthy();
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("6枚あれば追加のボタンを出さない。カメラが使えなければ設定を案内する", async () => {
    const { view } = renderManager({
      initialPhotos: ["1", "2", "3", "4", "5", "6"].map((id) => photo(id)),
    });
    await view;
    expect(screen.queryByRole("button", { name: "撮影して追加する" })).toBeNull();
    expect(screen.getByText("写真は6枚までです。")).toBeTruthy();
  });

  it("カメラの使用が許可されていなければ、端末の設定を開けるようにする", async () => {
    const { props, view } = renderManager({
      onPick: jest.fn().mockResolvedValue({ status: "denied", canAskAgain: false }),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "撮影して追加する" }));
    await fireEvent.press(screen.getByRole("button", { name: "端末の設定を開く" }));
    expect(props.onOpenSettings).toHaveBeenCalled();
  });
});

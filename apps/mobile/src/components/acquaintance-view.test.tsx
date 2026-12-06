import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { ApiError } from "@sakini/api-client";
import { ACQUAINTANCE_TEXT, type AcquaintanceItem, type AcquaintanceRequest } from "@sakini/shared";
import { AcquaintanceView } from "./acquaintance-view";

const work: AcquaintanceItem = {
  id: "a-work",
  kind: "workplace",
  // 日本時間 2026/12/06 0:30
  createdAt: "2026-12-05T15:30:00Z",
};
const school: AcquaintanceItem = {
  id: "a-school",
  kind: "school",
  createdAt: "2026-12-01T03:00:00Z",
};

type Add = jest.Mock<Promise<AcquaintanceItem>, [AcquaintanceRequest]>;
type Remove = jest.Mock<Promise<void>, [AcquaintanceItem]>;

// RNTL 14 では render と fireEvent が非同期（await する）
async function renderView({
  items = [work, school],
  max = 5,
  onAdd = jest.fn<Promise<AcquaintanceItem>, [AcquaintanceRequest]>(async (body) => ({
    id: "a-new",
    kind: body.kind,
    createdAt: "2026-12-06T01:00:00Z",
  })),
  onRemove = jest.fn<Promise<void>, [AcquaintanceItem]>(async () => undefined),
}: { items?: AcquaintanceItem[]; max?: number; onAdd?: Add; onRemove?: Remove } = {}) {
  await render(<AcquaintanceView items={items} max={max} onAdd={onAdd} onRemove={onRemove} />);
  return { onAdd, onRemove };
}

const row = (id: string) => within(screen.getByTestId(`acquaintance-${id}`));
const nameInput = () => screen.getByLabelText(ACQUAINTANCE_TEXT.nameLabel);
const addButton = () => screen.getByRole("button", { name: ACQUAINTANCE_TEXT.add });

describe("AcquaintanceView（知り合いを避ける。設計判断 207）", () => {
  it("説明と、登録した名前の種類と日付（日本時間）だけを出す。あと何件登録できるかも出す", async () => {
    await renderView();
    expect(screen.getByText(ACQUAINTANCE_TEXT.lead[0])).toBeTruthy();
    expect(row("a-work").getByText("会社・団体")).toBeTruthy();
    expect(row("a-work").getByText(ACQUAINTANCE_TEXT.registeredAt("2026/12/06"))).toBeTruthy();
    expect(row("a-school").getByText("学校")).toBeTruthy();
    expect(row("a-school").getByText(ACQUAINTANCE_TEXT.registeredAt("2026/12/01"))).toBeTruthy();
    expect(screen.getByText(ACQUAINTANCE_TEXT.remaining(3))).toBeTruthy();
  });

  it("登録していなければ、その旨を出す。名前が空のうちは登録できない", async () => {
    await renderView({ items: [] });
    expect(screen.getByText(ACQUAINTANCE_TEXT.empty)).toBeTruthy();
    expect(screen.getByText(ACQUAINTANCE_TEXT.remaining(5))).toBeTruthy();
    expect(addButton().props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );
  });

  it("選んだ種類と名前を送って登録し、一覧に足す。入力欄は空にし、残りの数を減らす", async () => {
    const { onAdd } = await renderView();
    await fireEvent.press(screen.getByRole("radio", { name: "学校" }));
    expect(screen.getByPlaceholderText(ACQUAINTANCE_TEXT.namePlaceholder.school)).toBeTruthy();
    await fireEvent.changeText(nameInput(), " サキニ大学 ");
    await fireEvent.press(addButton());
    expect(onAdd).toHaveBeenCalledWith({ kind: "school", name: "サキニ大学" });
    expect(row("a-new").getByText("学校")).toBeTruthy();
    expect(screen.getByText(ACQUAINTANCE_TEXT.added)).toBeTruthy();
    expect(nameInput().props.value).toBe("");
    expect(screen.getByText(ACQUAINTANCE_TEXT.remaining(2))).toBeTruthy();
  });

  it("「会社」だけのような名前は送らずに理由を出し、入れ直すと消す", async () => {
    const { onAdd } = await renderView();
    await fireEvent.changeText(nameInput(), "会社");
    await fireEvent.press(addButton());
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText(ACQUAINTANCE_TEXT.errors.generic)).toBeTruthy();
    await fireEvent.changeText(nameInput(), "サキニ商事");
    expect(screen.queryByText(ACQUAINTANCE_TEXT.errors.generic)).toBeNull();
  });

  it("登録できなかったら理由を出し、入れた名前はそのまま", async () => {
    await renderView({
      onAdd: jest.fn<Promise<AcquaintanceItem>, [AcquaintanceRequest]>(async () => {
        throw new ApiError("conflict", ACQUAINTANCE_TEXT.errors.duplicate, 409);
      }),
    });
    await fireEvent.changeText(nameInput(), "サキニ商事");
    await fireEvent.press(addButton());
    expect(screen.getByText(ACQUAINTANCE_TEXT.errors.duplicate)).toBeTruthy();
    expect(nameInput().props.value).toBe("サキニ商事");
    expect(screen.queryByTestId("acquaintance-a-new")).toBeNull();
  });

  it("登録できる数に達したら、入力欄の代わりにその旨を出す", async () => {
    const items = [work, school, ...["a3", "a4"].map((id) => ({ ...work, id }))];
    await renderView({ items });
    await fireEvent.changeText(nameInput(), "サキニ商事");
    await fireEvent.press(addButton());
    expect(screen.getByText(ACQUAINTANCE_TEXT.full)).toBeTruthy();
    expect(screen.queryByLabelText(ACQUAINTANCE_TEXT.nameLabel)).toBeNull();
  });

  it("消すのは確かめてから行い、一覧から外す。やめれば何もしない", async () => {
    const { onRemove } = await renderView();
    await fireEvent.press(row("a-work").getByRole("button", { name: ACQUAINTANCE_TEXT.remove }));
    expect(screen.getByText(ACQUAINTANCE_TEXT.removeConfirm)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: ACQUAINTANCE_TEXT.cancel }));
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.queryByText(ACQUAINTANCE_TEXT.removeConfirm)).toBeNull();

    await fireEvent.press(row("a-work").getByRole("button", { name: ACQUAINTANCE_TEXT.remove }));
    await fireEvent.press(
      row("a-work").getAllByRole("button", { name: ACQUAINTANCE_TEXT.remove }).at(-1)!,
    );
    expect(onRemove).toHaveBeenCalledWith(work);
    expect(screen.queryByTestId("acquaintance-a-work")).toBeNull();
    expect(screen.getByText(ACQUAINTANCE_TEXT.removed)).toBeTruthy();
    expect(screen.getByText(ACQUAINTANCE_TEXT.remaining(4))).toBeTruthy();
  });

  it("もう消えていた登録（not_found）は一覧から外す。ほかの失敗は理由を出し、一覧はそのまま", async () => {
    await renderView({
      onRemove: jest.fn<Promise<void>, [AcquaintanceItem]>(async (item) => {
        if (item.id === "a-work") throw new ApiError("not_found", "見つかりません。", 404);
        throw new ApiError("rate_limited", "回数が多すぎます。", 429);
      }),
    });
    await fireEvent.press(row("a-work").getByRole("button", { name: ACQUAINTANCE_TEXT.remove }));
    await fireEvent.press(
      row("a-work").getAllByRole("button", { name: ACQUAINTANCE_TEXT.remove }).at(-1)!,
    );
    expect(screen.queryByTestId("acquaintance-a-work")).toBeNull();
    expect(screen.getByText(ACQUAINTANCE_TEXT.removed)).toBeTruthy();

    await fireEvent.press(row("a-school").getByRole("button", { name: ACQUAINTANCE_TEXT.remove }));
    await fireEvent.press(
      row("a-school").getAllByRole("button", { name: ACQUAINTANCE_TEXT.remove }).at(-1)!,
    );
    expect(screen.getByText("回数が多すぎます。")).toBeTruthy();
    expect(screen.getByTestId("acquaintance-a-school")).toBeTruthy();
  });
});

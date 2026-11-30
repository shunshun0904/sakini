import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { BACKDROPS } from "@sakini/shared";
import { backdropSource } from "@/lib/backdrops";
import { Button, Screen, useScreenBackdrop } from "./ui";

// 安全な領域の大きさは、ライブラリが用意したテスト用の値にする
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

/** 背景の写真を敷く画面（押すと消す） */
function WithBackdrop() {
  const [name, setName] = useState<string | null>("female-1");
  useScreenBackdrop(backdropSource(name));
  return <Button onPress={() => setName(null)}>消す</Button>;
}

describe("画面の背景の写真（設計判断 136）", () => {
  it("画面の中から敷けて、いらなくなったら消える", async () => {
    await render(
      <Screen>
        <WithBackdrop />
      </Screen>,
    );
    expect(screen.getByTestId("screen-backdrop")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "消す" }));
    expect(screen.queryByTestId("screen-backdrop")).toBeNull();
  });

  it("背景の写真の名前は、用意した画像だけ（知らない名前・null は敷かない）", () => {
    expect(backdropSource("female-1")).not.toBeNull();
    expect(backdropSource("male-2")).not.toBeNull();
    expect(backdropSource("male-3")).toBeNull();
    expect(backdropSource(null)).toBeNull();
  });

  it("共有の BACKDROPS の名前には、すべてアプリの画像がある（足し忘れを防ぐ）", () => {
    for (const name of [...BACKDROPS.female, ...BACKDROPS.male]) {
      expect(backdropSource(name)).not.toBeNull();
    }
  });
});

import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { BACKDROPS } from "@sakini/shared";
import { backdropSource } from "@/lib/backdrops";
import { Text } from "./text";
import { Button, Card, Screen, useScreenBackdrop } from "./ui";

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

/** 写真を敷いた画面の、カードの外と中の文字と、ボタン（押すと写真を消す） */
function PhotoScreen() {
  const [name, setName] = useState<string | null>("female-1");
  useScreenBackdrop(backdropSource(name));
  return (
    <>
      <Text testID="outside">あと22問</Text>
      <Card>
        <Text testID="inside">お休みの日</Text>
      </Card>
      <Button onPress={() => setName(null)}>写真を消す</Button>
      <Button variant="text" onPress={() => undefined}>
        戻る
      </Button>
    </>
  );
}

/** 文字のふち（写真の上の文字だけに付ける。設計判断 162） */
function haloRadius(element: { props: { style?: unknown } }): unknown {
  return StyleSheet.flatten(element.props.style as never)?.textShadowRadius;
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

  it("写真の上の文字にだけふちを付け、カードと塗りのボタンの中には付けない。写真を消せばふちも消える（設計判断 162）", async () => {
    await render(
      <Screen>
        <PhotoScreen />
      </Screen>,
    );
    expect(haloRadius(screen.getByTestId("outside"))).toBe(6);
    expect(haloRadius(screen.getByText("戻る"))).toBe(6);
    expect(haloRadius(screen.getByTestId("inside"))).toBeUndefined();
    expect(haloRadius(screen.getByText("写真を消す"))).toBeUndefined();

    await fireEvent.press(screen.getByRole("button", { name: "写真を消す" }));
    expect(screen.queryByTestId("screen-backdrop")).toBeNull();
    expect(haloRadius(screen.getByTestId("outside"))).toBeUndefined();
    expect(haloRadius(screen.getByText("戻る"))).toBeUndefined();
  });
});

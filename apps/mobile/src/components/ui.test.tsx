import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { BACKDROPS, BACKDROP_BUBBLE_SPOTS } from "@sakini/shared";
import { backdropPhotos } from "@/lib/backdrops";
import { Text } from "./text";
import { Button, Card, Screen, useScreenBackdrop } from "./ui";

// 安全な領域の大きさは、ライブラリが用意したテスト用の値にする
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

/** 背景にシャボン玉を浮かべる画面（押すと消す） */
function WithBackdrop({ names }: { names: string[] }) {
  const [shown, setShown] = useState(true);
  useScreenBackdrop(backdropPhotos(shown ? names : []));
  return <Button onPress={() => setShown(false)}>消す</Button>;
}

/** シャボン玉を浮かべた画面の、カードの外と中の文字と、ボタン（押すと消す） */
function PhotoScreen() {
  const [shown, setShown] = useState(true);
  useScreenBackdrop(backdropPhotos(shown ? ["female-1"] : []));
  return (
    <>
      <Text testID="outside">あと22問</Text>
      <Card>
        <Text testID="inside">お休みの日</Text>
      </Card>
      <Button onPress={() => setShown(false)}>写真を消す</Button>
      <Button variant="text" onPress={() => undefined}>
        戻る
      </Button>
    </>
  );
}

/** 飾りなので読み上げない（その分も探す） */
const HIDDEN = { includeHiddenElements: true } as const;

/** 文字のふち（写真の上の文字だけに付ける。設計判断 162） */
function haloRadius(element: { props: { style?: unknown } }): unknown {
  return StyleSheet.flatten(element.props.style as never)?.textShadowRadius;
}

describe("画面の背景のシャボン玉（設計判断 136・173）", () => {
  it("画面の中から浮かべられて、いらなくなったら消える", async () => {
    await render(
      <Screen>
        <WithBackdrop names={["female-1", "female-2", "female-3", "female-4"]} />
      </Screen>,
    );
    expect(screen.getByTestId("screen-backdrop", HIDDEN)).toBeTruthy();
    expect(screen.getAllByTestId("backdrop-bubble-photo", HIDDEN)).toHaveLength(4);
    expect(screen.getAllByTestId("backdrop-bubble", HIDDEN)).toHaveLength(
      BACKDROP_BUBBLE_SPOTS.length - 4,
    );
    await fireEvent.press(screen.getByRole("button", { name: "消す" }));
    expect(screen.queryByTestId("screen-backdrop", HIDDEN)).toBeNull();
  });

  it("写真が玉の数より少なければ、残りは写真のない玉にする（写真が2枚のとき）", async () => {
    await render(
      <Screen>
        <WithBackdrop names={["male-1", "male-2"]} />
      </Screen>,
    );
    expect(screen.getAllByTestId("backdrop-bubble-photo", HIDDEN)).toHaveLength(2);
    expect(screen.getAllByTestId("backdrop-bubble", HIDDEN)).toHaveLength(
      BACKDROP_BUBBLE_SPOTS.length - 2,
    );
  });

  it("写真は用意した画像だけ（知らない名前は飛ばす）。同じ並びには同じ配列を返す", () => {
    expect(backdropPhotos(["female-1", "no-such-photo", "male-2"]).map((p) => p.key)).toEqual([
      "female-1",
      "male-2",
    ]);
    expect(backdropPhotos([])).toEqual([]);
    expect(backdropPhotos(["female-1", "female-2"])).toBe(backdropPhotos(["female-1", "female-2"]));
  });

  it("共有の BACKDROPS の名前には、すべてアプリの画像がある（足し忘れを防ぐ）", () => {
    const names = [...BACKDROPS.female, ...BACKDROPS.male];
    expect(backdropPhotos(names)).toHaveLength(names.length);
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
    expect(screen.queryByTestId("screen-backdrop", HIDDEN)).toBeNull();
    expect(haloRadius(screen.getByTestId("outside"))).toBeUndefined();
    expect(haloRadius(screen.getByText("戻る"))).toBeUndefined();
  });
});

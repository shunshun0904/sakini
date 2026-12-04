import { render, screen } from "@testing-library/react-native";
import { WORD_JOINER } from "@sakini/shared";
import { PhraseText } from "./text";
import { Button, Checkbox, Chip, Title } from "./ui";

// 画面のテストでは区切りの文字を入れない（jest.setup.js）。ここでは本物で確かめる
jest.unmock("@sakini/shared");

/** 文字の中身（区切りの文字は + にして見やすくする） */
function shown(text: string): string {
  return text.replaceAll(WORD_JOINER, "+");
}

describe("短い文言を区切りの良い所でだけ改行する（設計判断 186）", () => {
  it("まとまりの中の文字の間に WORD JOINER を入れ、読み上げには元の文言を渡す", async () => {
    await render(<PhraseText testID="t">リンクをコピー</PhraseText>);
    const text = screen.getByTestId("t");
    expect(shown(String(text.props.children))).toBe("リ+ン+ク+をコ+ピ+ー");
    expect(text.props.accessibilityLabel).toBe("リンクをコピー");
  });

  it("まとまりが1つだけの文言はそのままにし、名前も付けない", async () => {
    await render(<PhraseText testID="t">ログアウト</PhraseText>);
    const text = screen.getByTestId("t");
    expect(text.props.children).toBe("ログアウト");
    expect(text.props.accessibilityLabel).toBeUndefined();
  });

  it("押せる部品の側に名前があるとき（labelled）は、文字には名前を重ねない", async () => {
    await render(
      <PhraseText testID="t" labelled>
        グルメ・カフェ
      </PhraseText>,
    );
    const text = screen.getByTestId("t");
    expect(shown(String(text.props.children))).toBe("グ+ル+メ+・カ+フ+ェ");
    expect(text.props.accessibilityLabel).toBeUndefined();
  });

  it("ボタン・見出しは、元の文言の名前で読み上げられる", async () => {
    await render(
      <>
        <Title title="あなたのAIの確認・作り直し" />
        <Button onPress={() => undefined}>退会の手続きへ</Button>
      </>,
    );
    expect(screen.getByRole("header", { name: "あなたのAIの確認・作り直し" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "退会の手続きへ" })).toBeTruthy();
  });

  it("名前を持つ選択肢（チェック・札のボタン）は、名前が1つだけになる", async () => {
    await render(
      <>
        <Checkbox label="グルメ・カフェ" checked={false} onChange={() => undefined} tone="brand" />
        <Chip label="神奈川県だけ" onPress={() => undefined} />
      </>,
    );
    expect(screen.getAllByLabelText("グルメ・カフェ")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: "グルメ・カフェ" })).toBeTruthy();
    expect(screen.getAllByLabelText("神奈川県だけ")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "神奈川県だけ" })).toBeTruthy();
  });
});

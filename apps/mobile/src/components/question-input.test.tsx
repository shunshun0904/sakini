import { fireEvent, render, screen } from "@testing-library/react-native";
import { PREFECTURES, findQuestion, type AnswerValue, type Question } from "@sakini/shared";
import { QuestionInput } from "./question-input";

const ALL = PREFECTURES.map((p) => p.code);

function question(id: string): Question {
  const found = findQuestion(id);
  if (!found) throw new Error(`no question ${id}`);
  return found;
}

async function renderInput(id: string, value: AnswerValue | undefined, error?: string) {
  const onChange = jest.fn();
  await render(
    <QuestionInput
      question={question(id)}
      value={value}
      error={error}
      serviceArea={ALL}
      homePrefecture="13"
      onChange={onChange}
    />,
  );
  return onChange;
}

describe("QuestionInput", () => {
  it("文字の設問は、入力と文字数を出し、誤りを欄に出す", async () => {
    const onChange = await renderInput("display_name", "ゆう", "入力してください");
    expect(screen.getByText(/^2 \/ /)).toBeTruthy();
    expect(screen.getByText("入力してください")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("ニックネーム"), "ゆうた");
    expect(onChange).toHaveBeenCalledWith("ゆうた");
  });

  it("ひとつ選ぶ設問は、選んだ値を返す", async () => {
    const onChange = await renderInput("occupation", undefined);
    await fireEvent.press(screen.getByRole("radio", { name: "会社員" }));
    expect(onChange).toHaveBeenCalledWith("employee");
  });

  it("いくつか選ぶ設問は、上限まで選ぶと残りを選べなくする", async () => {
    const chosen = ["outdoor", "sports_watching", "fitness", "travel", "gourmet"];
    const onChange = await renderInput("interests", chosen);
    expect(screen.getByRole("checkbox", { name: "料理" }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByRole("checkbox", { name: "旅行" }));
    expect(onChange).toHaveBeenCalledWith(["outdoor", "sports_watching", "fitness", "gourmet"]);
  });

  it("範囲の設問は、下限と上限を一覧から選ぶ", async () => {
    const onChange = await renderInput("partner_age_range", { min: 25, max: 35 });
    await fireEvent.press(screen.getByRole("button", { name: "お相手の年齢（下限）：25歳" }));
    await fireEvent.press(screen.getByRole("radio", { name: "28歳" }));
    expect(onChange).toHaveBeenCalledWith({ min: 28, max: 35 });
  });

  it("はい・いいえの設問は、真偽を返す", async () => {
    const onChange = await renderInput("children_dealbreaker", undefined);
    const q = question("children_dealbreaker");
    if (q.type !== "boolean") throw new Error("boolean のはず");
    await fireEvent.press(screen.getByRole("radio", { name: q.falseLabel }));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("お相手の居住地は、住んでいる都道府県から「となりまで」などでまとめて選べる", async () => {
    const onChange = await renderInput("partner_prefectures", ["13"]);
    expect(screen.getByText(/1都道府県を選んでいます/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "東京都だけ" }).props.accessibilityState,
    ).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByRole("button", { name: "全国" }));
    expect(onChange).toHaveBeenCalledWith(ALL);
    // 住んでいる地方は開いていて、1つずつ選べる
    await fireEvent.press(screen.getByRole("checkbox", { name: "神奈川県" }));
    expect(onChange).toHaveBeenLastCalledWith(["13", "14"]);
  });
});

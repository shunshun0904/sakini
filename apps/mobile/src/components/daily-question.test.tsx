import { fireEvent, render, screen } from "@testing-library/react-native";
import { DAILY_QUESTION_TEXT, findQuestion } from "@sakini/shared";
import { DailyAnswerList, DailyQuestion } from "./daily-question";

const question = findQuestion("daily_pet");
if (!question) throw new Error("質問がない");

describe("DailyQuestion（今日の1問。設計判断 241）", () => {
  it("選んで答えると保存し、次は明日だと伝える", async () => {
    const onSave = jest.fn(async () => ({ ok: true as const }));
    const onOpenAnswers = jest.fn();
    await render(
      <DailyQuestion
        state={{ kind: "ask", question }}
        onSave={onSave}
        onOpenAnswers={onOpenAnswers}
      />,
    );
    // お相手にも見えることを、答える前に伝える
    expect(screen.getByText(new RegExp(DAILY_QUESTION_TEXT.visibleNote))).toBeTruthy();
    await fireEvent.press(screen.getByText(DAILY_QUESTION_TEXT.submit));
    expect(screen.getByText(DAILY_QUESTION_TEXT.empty)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("猫派"));
    await fireEvent.press(screen.getByText(DAILY_QUESTION_TEXT.submit));
    expect(onSave).toHaveBeenCalledWith("daily_pet", "cat");
    expect(await screen.findByText(DAILY_QUESTION_TEXT.answered)).toBeTruthy();
    await fireEvent.press(screen.getByText(DAILY_QUESTION_TEXT.toAnswers));
    expect(onOpenAnswers).toHaveBeenCalled();
  });

  it("保存できなければ理由を出し、もう一度答えられる", async () => {
    await render(
      <DailyQuestion
        state={{ kind: "ask", question }}
        onSave={async () => ({ ok: false, message: DAILY_QUESTION_TEXT.failed })}
        onOpenAnswers={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByText("犬派"));
    await fireEvent.press(screen.getByText(DAILY_QUESTION_TEXT.submit));
    expect(await screen.findByText(DAILY_QUESTION_TEXT.failed)).toBeTruthy();
    expect(screen.getByText(DAILY_QUESTION_TEXT.submit)).toBeTruthy();
  });

  it("すべて答えたら何も出さない", async () => {
    await render(
      <DailyQuestion state={{ kind: "finished" }} onSave={jest.fn()} onOpenAnswers={jest.fn()} />,
    );
    expect(screen.queryByText(DAILY_QUESTION_TEXT.title)).toBeNull();
  });
});

describe("DailyAnswerList（これまでの答え）", () => {
  it("答えを見て、1つずつ消せる", async () => {
    const onSave = jest.fn(async () => ({ ok: true as const }));
    await render(
      <DailyAnswerList
        answers={[
          { id: "daily_rhythm", label: "朝型？ 夜型？", answer: "夜型" },
          { id: "daily_pet", label: "犬派？ 猫派？", answer: "猫派" },
        ]}
        onSave={onSave}
      />,
    );
    await fireEvent.press(screen.getByLabelText("「犬派？ 猫派？」の答えを消す"));
    expect(onSave).toHaveBeenCalledWith("daily_pet", "");
    expect(screen.queryByText("猫派")).toBeNull();
    expect(screen.getByText("夜型")).toBeTruthy();
  });
});

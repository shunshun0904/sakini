import { fireEvent, render, screen } from "@testing-library/react-native";
import {
  PREFECTURES,
  QUESTIONNAIRE_INTRO,
  questionnaireSizeText,
  type Answers,
} from "@sakini/shared";
import type { OwnPhoto } from "@/lib/profile";
import { QuestionnaireView, startStepIndex } from "./questionnaire-view";

const ALL = PREFECTURES.map((p) => p.code);
const STYLE_ANSWERS: Answers = {
  tone: "polite",
  message_length: "short",
  emoji: "none",
  humor: "low",
};
const photo: OwnPhoto = {
  id: "p1",
  storagePath: "u1/a.jpg",
  reviewStatus: "approved",
  signedUrl: "https://signed/u1/a.jpg",
};

function renderView(overrides: Partial<Parameters<typeof QuestionnaireView>[0]> = {}) {
  const props = {
    initialAnswers: {},
    serviceArea: ALL,
    homePrefecture: "13",
    alreadyCompleted: false,
    photos: [],
    onSave: jest.fn().mockResolvedValue({ ok: true, next: "/onboarding/agent" }),
    onPickPhoto: jest.fn(),
    onUploadPhoto: jest.fn(),
    onRemovePhoto: jest.fn(),
    onOpenSettings: jest.fn(),
    onFinish: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { props, view: render(<QuestionnaireView {...props} />) };
}

describe("startStepIndex", () => {
  it("写真の段・設問のある段から始める。知らない値は最初の段", () => {
    expect(startStepIndex("photos")).toBe(4);
    expect(startStepIndex("partner-area")).toBe(1);
    expect(startStepIndex("tone")).toBe(3);
    expect(startStepIndex("nope")).toBe(0);
    expect(startStepIndex(undefined)).toBe(0);
  });
});

describe("QuestionnaireView", () => {
  it("初めて答えるときは、最初の段にじっくり派への案内を出す。直すときは出さない（設計判断 135）", async () => {
    await renderView().view;
    expect(screen.getByText(QUESTIONNAIRE_INTRO.title)).toBeTruthy();
    expect(screen.getByText(questionnaireSizeText())).toBeTruthy();
    await renderView({ alreadyCompleted: true }).view;
    expect(screen.queryByText(QUESTIONNAIRE_INTRO.title)).toBeNull();
  });

  it("答えていない必須の設問があれば、保存せずに理由を出す", async () => {
    const { props, view } = renderView();
    await view;
    expect(screen.getByText("1 / 5")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "保存して次へ" }));
    expect(props.onSave).not.toHaveBeenCalled();
    expect(screen.getByText("未回答や入力の誤りがあります。")).toBeTruthy();
    expect(screen.getAllByText("回答してください").length).toBeGreaterThan(1);
  });

  it("段ごとに保存して写真へ進み、最後に次の画面へ移る", async () => {
    const { props, view } = renderView({ initialAnswers: STYLE_ANSWERS, start: "tone" });
    await view;
    expect(screen.getByText("4 / 5")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "保存して写真へ" }));
    expect(props.onSave).toHaveBeenCalledWith({
      ...STYLE_ANSWERS,
      favorite_topics: [],
      avoid_topics: "",
    });
    expect(screen.getByText("5 / 5")).toBeTruthy();
    expect(screen.getByText(/^写真 0枚/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "あなたのAIを作る" }));
    expect(props.onFinish).toHaveBeenCalledWith("/onboarding/agent");
  });

  it("保存できなければ、理由と設問ごとの誤りを出す", async () => {
    const { view } = renderView({
      initialAnswers: STYLE_ANSWERS,
      start: "tone",
      onSave: jest.fn().mockResolvedValue({
        ok: false,
        message: "入力を確認してください。",
        fieldErrors: { tone: "選択肢から選んでください" },
      }),
    });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "保存して写真へ" }));
    expect(await screen.findByText("入力を確認してください。")).toBeTruthy();
    expect(screen.getByText("選択肢から選んでください")).toBeTruthy();
    expect(screen.getByText("4 / 5")).toBeTruthy();
  });

  it("お相手の居住地を初めて答えるときは、住んでいる都道府県と、となりを選んだ状態から始める", async () => {
    const { view } = renderView({ start: "partner_prefectures" });
    await view;
    expect(
      screen.getByRole("button", { name: "となりまで" }).props.accessibilityState,
    ).toMatchObject({ selected: true });
  });

  it("登録のあとの直しは、写真の段から始められ、「保存して戻る」で終える", async () => {
    const { props, view } = renderView({
      alreadyCompleted: true,
      start: "photos",
      photos: [photo],
    });
    await view;
    expect(screen.getByText("質問票の編集")).toBeTruthy();
    expect(screen.getByText(/^写真 1枚/)).toBeTruthy();
    expect(screen.getByText("直した内容は、あなたのAIにも反映します")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "保存して戻る" }));
    expect(props.onFinish).toHaveBeenCalled();
  });
});

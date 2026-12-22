import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import {
  ALL_QUESTIONS,
  BACKDROP_NOTE,
  MEANINGLESS_ANSWER_TEXT,
  PREFECTURES,
  QUESTIONNAIRE,
  QUESTIONNAIRE_INTRO,
  QUESTION_FLOW,
  SELF_INTRO_DRAFT_HINT,
  aiUnderstanding,
  matchingCountText,
  questionnaireSizeText,
  questionnaireThanks,
  selfIntroDraft,
  stepCheer,
  type Answers,
} from "@sakini/shared";
import type { ReactElement } from "react";
import { AnalyticsContext, type AnalyticsClient } from "@/lib/analytics";
import type { OwnPhoto } from "@/lib/profile";
import { QuestionnaireView, startStepIndex } from "./questionnaire-view";

const ALL = PREFECTURES.map((p) => p.code);
const STYLE_ANSWERS: Answers = {
  tone: "polite",
  message_length: "short",
  emoji: "none",
  humor: "low",
};
/** ふつうの自己紹介（30文字以上） */
const SELF_INTRO =
  "都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。";
const photo: OwnPhoto = {
  id: "p1",
  storagePath: "u1/a.jpg",
  reviewStatus: "approved",
  signedUrl: "https://signed/u1/a.jpg",
};

/** 指定した設問より前の、必須の設問に答えた回答（指定がなければ全部の必須の設問） */
function answeredBefore(id?: string): Answers {
  const answers: Answers = { display_name: "さき", seeking_gender: "female" };
  for (const question of ALL_QUESTIONS) {
    if (question.id === id) break;
    if (!question.required || answers[question.id] !== undefined) continue;
    switch (question.type) {
      case "single":
        answers[question.id] = question.options[0]?.value ?? "";
        break;
      case "multi":
        answers[question.id] = [question.options[0]?.value ?? ""];
        break;
      case "text":
        // 意味のない答え（同じ文字のくり返しなど）ははじかれるので、ふつうの文にする（設計判断 163）
        answers[question.id] = question.id === "display_name" ? "さき" : SELF_INTRO;
        break;
      case "range":
        answers[question.id] = { min: question.min, max: question.max };
        break;
      case "boolean":
        answers[question.id] = false;
        break;
      case "prefectures":
        answers[question.id] = ["13"];
        break;
    }
  }
  if (id && id in answers) delete answers[id];
  return answers;
}

function renderView(
  overrides: Partial<Parameters<typeof QuestionnaireView>[0]> = {},
  wrap: (node: ReactElement) => ReactElement = (node) => node,
) {
  const props = {
    initialAnswers: {},
    serviceArea: ALL,
    homePrefecture: "13",
    alreadyCompleted: false,
    photos: [],
    onSave: jest.fn().mockResolvedValue({ ok: true, next: "/onboarding/agent" }),
    onCountMatches: jest.fn().mockResolvedValue(null),
    onPickPhoto: jest.fn(),
    onUploadPhoto: jest.fn(),
    onMakeFirstPhoto: jest.fn(),
    onRemovePhoto: jest.fn(),
    onOpenSettings: jest.fn(),
    onFinish: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { props, view: render(wrap(<QuestionnaireView {...props} />)) };
}

/** 「基本情報・1 / 32」の形の進み具合 */
function progressText(flowIndex: number): string {
  const current = QUESTION_FLOW[flowIndex];
  const title = current ? QUESTIONNAIRE[current.stepIndex]?.title : "";
  return `${title}・${flowIndex + 1} / ${QUESTION_FLOW.length}`;
}

const indexOf = (id: string) => QUESTION_FLOW.findIndex((q) => q.question.id === id);

describe("startStepIndex", () => {
  it("写真の段・設問のある段から始める。知らない値は最初の段", () => {
    expect(startStepIndex("photos")).toBe(4);
    expect(startStepIndex("partner-area")).toBe(1);
    expect(startStepIndex("tone")).toBe(3);
    expect(startStepIndex("nope")).toBe(0);
    expect(startStepIndex(undefined)).toBe(0);
  });
});

describe("QuestionnaireView：初めて答えるときは1問ずつ（設計判断 136）", () => {
  it("最初の設問に、じっくり派への案内と進み具合を出す。直すときは段ごとで、案内は出さない（設計判断 135）", async () => {
    await renderView().view;
    expect(screen.getByText(QUESTIONNAIRE_INTRO.title)).toBeTruthy();
    // 1問ごとに自動で保存し、閉じても続きから始まることを伝える（設計判断 171）
    expect(screen.getByText(QUESTIONNAIRE_INTRO.resume)).toBeTruthy();
    expect(screen.getByText(questionnaireSizeText())).toBeTruthy();
    expect(screen.getByText(progressText(0))).toBeTruthy();
    expect(screen.getByText(`あと${QUESTION_FLOW.length - 1}問`)).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "質問の進み具合" })).toBeTruthy();
    await renderView({ alreadyCompleted: true }).view;
    expect(screen.queryByText(QUESTIONNAIRE_INTRO.title)).toBeNull();
    expect(screen.getByText("1 / 5")).toBeTruthy();
    // 直すときは段ごとに保存し、開き直すと最初の段から始まるので、保存のことは書かない（設計判断 171）
    expect(screen.getByText(QUESTIONNAIRE_INTRO.editLead)).toBeTruthy();
    expect(screen.queryByText(QUESTIONNAIRE_INTRO.resume)).toBeNull();
  });

  it("必須の設問は、答えずに進めない", async () => {
    const { props, view } = renderView();
    await view;
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(props.onSave).not.toHaveBeenCalled();
    expect(screen.getByText("回答してください")).toBeTruthy();
  });

  it("意味のない答え（同じ文字のくり返しなど）は、やわらかい文言で書き直してもらう（設計判断 163）", async () => {
    const { props, view } = renderView({ initialAnswers: answeredBefore("self_intro") });
    await view;
    const intro = QUESTION_FLOW[indexOf("self_intro")]?.question.label ?? "";
    // 30文字に届かなくても、文字数より先に知らせる
    await fireEvent.changeText(screen.getByLabelText(intro), "ああああああああああああ");
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(props.onSave).not.toHaveBeenCalled();
    expect(screen.getByText(MEANINGLESS_ANSWER_TEXT)).toBeTruthy();
    expect(screen.getByText(progressText(indexOf("self_intro")))).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText(intro), SELF_INTRO);
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(props.onSave).toHaveBeenCalledWith({ self_intro: SELF_INTRO });
    expect(screen.queryByText(MEANINGLESS_ANSWER_TEXT)).toBeNull();
  });

  it("答えると1問分だけ保存し、あなたのAIがひとこと返して、次の設問へ進む", async () => {
    const { props, view } = renderView();
    await view;
    const label = QUESTION_FLOW[0]?.question.label ?? "";
    await fireEvent.changeText(screen.getByLabelText(label), "さき");
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(props.onSave).toHaveBeenCalledWith({ display_name: "さき" });
    expect(
      await screen.findByText("さきさん、よろしくお願いします。あなたの代わりに話すAIです。"),
    ).toBeTruthy();
    expect(screen.getByText(progressText(1))).toBeTruthy();
    // 2問目からは、最初の案内を出さない。戻ると1問目に戻る
    expect(screen.queryByText(QUESTIONNAIRE_INTRO.title)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "戻る" }));
    expect(screen.getByText(progressText(0))).toBeTruthy();
  });

  it("1つ選ぶ設問は、選ぶと保存して次へ進む", async () => {
    const { props, view } = renderView({ initialAnswers: { display_name: "さき" } });
    await view;
    const gender = QUESTION_FLOW[1]?.question;
    if (gender?.type !== "single") throw new Error("2問目は1つ選ぶ設問");
    const option = gender.options[0];
    await fireEvent.press(screen.getByRole("radio", { name: option?.label ?? "" }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith({ gender: option?.value }));
    expect(await screen.findByText(progressText(2))).toBeTruthy();
  });

  it("選んですぐ「次へ」を押しても、1回だけ保存して1問だけ進む", async () => {
    const { props, view } = renderView({ initialAnswers: { display_name: "さき" } });
    await view;
    const gender = QUESTION_FLOW[1]?.question;
    if (gender?.type !== "single") throw new Error("2問目は1つ選ぶ設問");
    await fireEvent.press(screen.getByRole("radio", { name: gender.options[0]?.label ?? "" }));
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText(progressText(2))).toBeTruthy();
    // 選んだあとの自動の「次へ」の時間（0.35秒）を過ぎても、もう一度は保存しない
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(props.onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByText(progressText(2))).toBeTruthy();
  });

  it("任意の1つ選ぶ設問（答え方）は、選ばずに「次へ」で進め、空を送って消す（選ばないときはふつう。設計判断 230）", async () => {
    const { props, view } = renderView({ initialAnswers: answeredBefore("humor") });
    await view;
    const humor = QUESTION_FLOW[indexOf("humor")]?.question;
    if (humor?.type !== "single") throw new Error("冗談やユーモアは1つ選ぶ設問");
    await fireEvent.press(screen.getByRole("radio", { name: humor.options[0]?.label ?? "" }));
    expect(await screen.findByText(progressText(indexOf("strictness")))).toBeTruthy();
    const strictness = QUESTION_FLOW[indexOf("strictness")]?.question;
    if (strictness?.type !== "single" || strictness.required)
      throw new Error("答え方は任意の1つ選ぶ設問");
    expect(screen.getByText(strictness.label)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText(progressText(indexOf("favorite_topics")))).toBeTruthy();
    expect(props.onSave).toHaveBeenLastCalledWith({ strictness: [] });
    expect(screen.queryByText("回答してください")).toBeNull();
  });

  it("閉じても、答えたところの次から始める（お相手の居住地は、住んでいる都道府県と、となりを選んだ状態から）", async () => {
    await renderView({ initialAnswers: answeredBefore("partner_prefectures") }).view;
    expect(screen.getByText(progressText(indexOf("partner_prefectures")))).toBeTruthy();
    expect(screen.queryByText(QUESTIONNAIRE_INTRO.title)).toBeNull();
    expect(
      screen.getByRole("button", { name: "となりまで" }).props.accessibilityState,
    ).toMatchObject({ selected: true });
  });

  it("お相手に希望する性別がわかれば、背景の写真が架空の人物だと書き添える", async () => {
    await renderView({ initialAnswers: { display_name: "さき", seeking_gender: "male" } }).view;
    expect(screen.getByText(BACKDROP_NOTE)).toBeTruthy();
    await renderView({ initialAnswers: { display_name: "さき", seeking_gender: "other" } }).view;
    expect(screen.queryByText(BACKDROP_NOTE)).toBeNull();
  });

  it("希望条件を答え終えたら、条件に合う人数を出す（少ないときは出さない）", async () => {
    const answers = answeredBefore("life_priorities");
    const { props, view } = renderView({
      initialAnswers: answers,
      onCountMatches: jest.fn().mockResolvedValue(25),
    });
    await view;
    expect(await screen.findByText(matchingCountText(25) ?? "")).toBeTruthy();
    expect(props.onCountMatches).toHaveBeenCalledTimes(1);

    const few = renderView({ initialAnswers: answers });
    await few.view;
    await waitFor(() => expect(few.props.onCountMatches).toHaveBeenCalled());
    expect(screen.queryByText(/人登録しています/)).toBeNull();

    // 希望条件を答える前は、数えない
    const early = renderView();
    await early.view;
    expect(early.props.onCountMatches).not.toHaveBeenCalled();
  });

  it("自己紹介は、それまでの答えから下書きを作れる", async () => {
    const answers = answeredBefore("self_intro");
    await renderView({ initialAnswers: answers }).view;
    await fireEvent.press(screen.getByRole("button", { name: "答えから下書きを作る" }));
    const draft = selfIntroDraft(answers) ?? "";
    expect(draft.length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue(draft)).toBeTruthy();
    expect(screen.getByText(SELF_INTRO_DRAFT_HINT)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "答えから下書きを作る" })).toBeNull();
  });

  it("計測に送るのは、何問目と段の名前だけ（答えの中身は送らない）", async () => {
    const client: AnalyticsClient = {
      setCollectionEnabled: jest.fn(),
      logScreenView: jest.fn(),
      logQuestionnaireQuestion: jest.fn().mockResolvedValue(undefined),
    };
    const { view } = renderView({ initialAnswers: { display_name: "さき" } }, (node) => (
      <AnalyticsContext.Provider value={client}>{node}</AnalyticsContext.Provider>
    ));
    await view;
    expect(client.logQuestionnaireQuestion).toHaveBeenLastCalledWith(2, "basic");
    await fireEvent.press(screen.getByRole("button", { name: "戻る" }));
    expect(client.logQuestionnaireQuestion).toHaveBeenLastCalledWith(1, "basic");
  });

  it("段を答え終えたら、あなたのAIが励ます（任意の設問を空のまま進んでも。設計判断 161）", async () => {
    await renderView({ initialAnswers: answeredBefore("self_intro") }).view;
    const intro = QUESTION_FLOW[indexOf("self_intro")]?.question.label ?? "";
    await fireEvent.changeText(screen.getByLabelText(intro), SELF_INTRO);
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText(stepCheer(indexOf("self_intro")) ?? "")).toBeTruthy();
    expect(screen.getByText(progressText(indexOf("self_intro") + 1))).toBeTruthy();

    // 価値観の最後（任意）は、話し方の最初から戻って、空のまま進む
    await renderView({ initialAnswers: answeredBefore("tone") }).view;
    await fireEvent.press(screen.getByRole("button", { name: "戻る" }));
    expect(screen.getByText(progressText(indexOf("values_note")))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText(stepCheer(indexOf("values_note")) ?? "")).toBeTruthy();
    expect(screen.getByText(/もうちょっとです！$/)).toBeTruthy();
  });

  it("最後の設問を保存したら写真へ進み、「あなたのAIを作る」で次の画面へ移る", async () => {
    const { props, view } = renderView({
      initialAnswers: answeredBefore(),
      onSave: jest.fn().mockResolvedValue({ ok: true, next: "/onboarding/agent" }),
    });
    await view;
    expect(screen.getByText("最後の質問です！")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "保存して写真へ" }));
    const last = QUESTION_FLOW[QUESTION_FLOW.length - 1]?.question;
    expect(props.onSave).toHaveBeenCalledWith({ [last?.id ?? ""]: "" });
    expect(await screen.findByText("5 / 5")).toBeTruthy();
    // 答え終えたら、写真の画面の上でお礼を言う（設計判断 161）
    const thanks = questionnaireThanks(aiUnderstanding(answeredBefore()));
    expect(screen.getByText(thanks.title)).toBeTruthy();
    for (const line of thanks.lines) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText(/^写真 0枚/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "あなたのAIを作る" }));
    expect(props.onFinish).toHaveBeenCalledWith("/onboarding/agent");
  });

  it("保存できなければ、理由を出して同じ設問のまま", async () => {
    const { view } = renderView({
      onSave: jest.fn().mockResolvedValue({
        ok: false,
        message: "入力を確認してください。",
        fieldErrors: { display_name: "使えない文字が入っています" },
      }),
    });
    await view;
    await fireEvent.changeText(screen.getByLabelText(QUESTION_FLOW[0]?.question.label ?? ""), "x");
    await fireEvent.press(screen.getByRole("button", { name: "次へ" }));
    expect(await screen.findByText("入力を確認してください。")).toBeTruthy();
    expect(screen.getByText("使えない文字が入っています")).toBeTruthy();
    expect(screen.getByText(progressText(0))).toBeTruthy();
  });
});

describe("QuestionnaireView：登録のあとの直しは段ごと", () => {
  it("答えていない必須の設問があれば、保存せずに理由を出す", async () => {
    const { props, view } = renderView({ alreadyCompleted: true });
    await view;
    expect(screen.getByText("1 / 5")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "保存して次へ" }));
    expect(props.onSave).not.toHaveBeenCalled();
    expect(screen.getByText("未回答や入力の誤りがあります。")).toBeTruthy();
    expect(screen.getAllByText("回答してください").length).toBeGreaterThan(1);
  });

  it("段ごとに保存して写真へ進み、「保存して戻る」で終える", async () => {
    const { props, view } = renderView({
      alreadyCompleted: true,
      initialAnswers: STYLE_ANSWERS,
      start: "tone",
    });
    await view;
    expect(screen.getByText("4 / 5")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "保存して写真へ" }));
    // 答えていない任意の設問は、空を送って消す（答え方は、選ばないときはふつう。設計判断 230）
    expect(props.onSave).toHaveBeenCalledWith({
      ...STYLE_ANSWERS,
      strictness: [],
      favorite_topics: [],
      avoid_topics: "",
    });
    expect(screen.getByText("5 / 5")).toBeTruthy();
    // 直すときは、お礼を出さない（初めて答え終えたときだけ）
    expect(screen.queryByText(/おつかれさまでした/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "保存して戻る" }));
    expect(props.onFinish).toHaveBeenCalledWith("/onboarding/agent");
  });

  it("保存できなければ、理由と設問ごとの誤りを出す", async () => {
    const { view } = renderView({
      alreadyCompleted: true,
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

  it("写真の段から始められ、「保存して戻る」で終える", async () => {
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

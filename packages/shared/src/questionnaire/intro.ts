import { QUESTIONNAIRE } from "./definition";

/**
 * 質問票の最初に出す文言（Web とアプリで共通。設計判断 135）。
 * じっくり自分を伝えたい人に向けて、手間がかかることと、それがあなたのAIの話し方に効くことを正直に伝える。
 * 「効く」と書くのは仕組みのとおりのことだけ（あなたのAIは、質問票の回答をもとに人物像を作って話す）
 */
export const QUESTIONNAIRE_INTRO = {
  title: "じっくり派のための、AIマッチングです",
  body: "ここで答えたことをもとに、あなたのAIが、あなたの代わりにお相手のAIと話します。ていねいに答えるほど、あなたらしく話します。",
  /**
   * 初めて答えるときの、画面の上の説明。答えはクッキーではなく、1問ごとにサーバー（questionnaire_answers）へ
   * 保存し、次に開いたときは必須でまだ答えていない最初の設問から始める（resumeFlowIndex。設計判断 136・171）
   */
  resume:
    "回答は1問ごとに自動で保存します。途中で閉じても、次に開いたときに続きから始まります（Web とアプリのどちらでも）。",
  /**
   * 答え終えたあとの「質問票の編集」の、画面の上の説明。編集は段ごとに「次へ」で保存し、開き直すと
   * 最初の段から始まるので、保存のことは書かない（設計判断 171）
   */
  editLead: "回答をもとに、あなたの代わりに話す「あなたのAI」を作ります。",
} as const;

/** 質問票の大きさ（段の数・設問の数・必須の数・必須の文章の設問） */
export function questionnaireSize(): {
  steps: number;
  questions: number;
  required: number;
  requiredTextLabels: string[];
} {
  const all = QUESTIONNAIRE.flatMap((step) => step.questions);
  return {
    steps: QUESTIONNAIRE.length,
    questions: all.length,
    required: all.filter((q) => q.required).length,
    requiredTextLabels: all.filter((q) => q.required && q.type === "text").map((q) => q.label),
  };
}

/** 「質問は4つの段で31問（必須は27問）。…文章を書くのは、ニックネームと自己紹介の2つだけです。」 */
export function questionnaireSizeText(): string {
  const size = questionnaireSize();
  const labels = size.requiredTextLabels;
  return `質問は${size.steps}つの段で${size.questions}問（必須は${size.required}問）。ほとんどタップで答えられ、文章を書くのは、${labels.join("と")}の${labels.length}つだけです。`;
}

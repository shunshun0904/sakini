import { QUESTIONNAIRE } from "./definition";

/**
 * 質問票の最初に出す文言（Web とアプリで共通。設計判断 135）。
 * じっくり自分を伝えたい人に向けて、手間がかかることと、それがあなたのAIの話し方に効くことを正直に伝える。
 * 「効く」と書くのは仕組みのとおりのことだけ（あなたのAIは、質問票の回答をもとに人物像を作って話す）
 */
export const QUESTIONNAIRE_INTRO = {
  title: "じっくり派のための、AIマッチングです",
  body: "ここで答えたことをもとに、あなたのAIが、あなたの代わりにお相手のAIと話します。ていねいに答えるほど、あなたらしく話します。",
  resume: "途中で閉じても、保存したところから再開できます。",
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

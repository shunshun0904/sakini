import { MINIMUM_AGE } from "./constants/legal";
import { questionnaireSize } from "./questionnaire/intro";

/**
 * 「マッチングまでの流れ」（Web のトップと、アプリのログイン前の画面で共通。設計判断 221）。
 * 登録の手続き（質問票 → あなたのAI → 年齢確認）から、AIマッチング・本マッチングまでの5段を、絵と短い文で見せる。
 * 並びは登録の順（resolveNextPath・ONBOARDING_STEPS）と同じ。同意と居住地は絵にしない（手続きだけなので）。
 * 書くのは仕組みのとおりのことだけ：
 *   ・回答は1問ごとに自動で保存する（QUESTIONNAIRE_INTRO.resume）
 *   ・サンプル会話で、あなたのAIの話し方を確かめられる（AGENT_ACTION_TEXT.lead）
 *   ・年齢確認は、本人確認書類と自撮りを運営が目視で確かめる（AGENT_START_TEXT.toAgeNote）
 *   ・AIどうしが数日かけて話し、会話は毎日少しずつ届く（TALK_TEXT.schedule）
 *   ・いいねは2晩目の6時から（proposals.likes_from。マイグレーション 20261205100100）
 *
 * 絵は画像生成（Gemini API の Nano Banana。場面2は Pro、ほかは 2.1）で作った、架空の人物と AI のキャラクター
 * （docs/architecture.md の設計判断 221）。
 * Web は apps/web/src/assets/how-it-works、アプリは apps/mobile/assets/how-it-works に、id と同じ名前の
 * webp（1200×896）を置く。両方に同じ画像があることは、それぞれのテストで確かめる
 */

export const HOW_IT_WORKS_STEP_IDS = [
  "questions",
  "your-ai",
  "age-check",
  "ai-talk",
  "match",
] as const;

export type HowItWorksStepId = (typeof HOW_IT_WORKS_STEP_IDS)[number];

export interface HowItWorksStep {
  id: HowItWorksStepId;
  /** 段の番号と、登録・AIマッチング・本マッチングのどこか（例：STEP 1　登録） */
  label: string;
  title: string;
  body: string;
  /** 絵の代替テキスト。見出しと説明に書いたことは繰り返さず、絵に描かれていることを書く */
  alt: string;
}

/** 絵の大きさ（ほぼ 4:3。画像生成の 4:3 の出力 2400×1792 を半分にした） */
export const HOW_IT_WORKS_IMAGE_SIZE = { width: 1200, height: 896 } as const;

export const HOW_IT_WORKS_TEXT = {
  title: "マッチングまでの流れ",
  lead: "AIが先に話す「AIマッチング」と、本人どうしがつながる「本マッチング」。登録から本マッチングまでの流れです。",
  /** アプリのログインの画面から、この流れの画面を開くリンク */
  link: "マッチングまでの流れを見る",
} as const;

const QUESTION_COUNT = questionnaireSize().questions;

export const HOW_IT_WORKS_STEPS: readonly HowItWorksStep[] = [
  {
    id: "questions",
    label: "STEP 1　登録",
    title: "質問に答える",
    body: `好きなことや大切にしていること、話し方など${QUESTION_COUNT}問に答えます。回答は1問ごとに自動で保存されるので、少しずつ進められます。`,
    alt: "ソファでくつろぎながら、スマートフォンを操作する女性。まわりに音楽やコーヒー、本などのアイコンのカードが浮かび、いくつかにチェックが付いている",
  },
  {
    id: "your-ai",
    label: "STEP 2　登録",
    title: "あなたのAIができる",
    body: "回答をもとに、あなたの代わりにお相手と話す「あなたのAI」ができます。サンプル会話で、あなたらしく話すか確かめられます。",
    alt: "女性のスマートフォンから、芽の生えた丸いAIのキャラクターが飛び出して、手を振っている",
  },
  {
    id: "age-check",
    label: "STEP 3　登録",
    title: "年齢を確認する",
    body: `全員、本人確認書類と自撮りを出し、運営が目視で年齢を確かめます（${MINIMUM_AGE}歳未満の方はご利用いただけません）。`,
    alt: "スマートフォンを持つ女性の上に、チェックの付いた身分証のカードと盾のマークが浮かび、AIのキャラクターがほほえんでいる",
  },
  {
    id: "ai-talk",
    label: "STEP 4　AIマッチング",
    title: "毎晩、AIどうしが話す",
    body: "毎晩、あなたのAIが新しいお相手を選びます（AIマッチング）。AIどうしが数日かけて話し、その会話が毎日少しずつ届きます。",
    alt: "夜空に浮かぶ雲の上で、2体のAIのキャラクターが吹き出しを交わして楽しそうに話している。下には、離れて建つ2軒の家",
  },
  {
    id: "match",
    label: "STEP 5　本マッチング",
    title: "お互いに「いいね」で、本マッチング",
    body: "会話を読んで気になったら「いいね」（2日目の朝から）。お互いに「いいね」したら本マッチング。本人どうしでメッセージできます。",
    alt: "別々の場所にいる女性と男性が、スマートフォンを見てほほえんでいる。2つの画面のあいだにハートが浮かび、下で2体のAIが紙吹雪の中で喜んでいる",
  },
];

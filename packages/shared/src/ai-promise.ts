import { AUTO_MATCHING_TEXT } from "./matching-limits";

/**
 * あなたのAIの約束（Web の /promise とアプリの画面で共通。設計判断 250）。
 * AI が話すこと・話さないこと・本人が決めること・いつでも止められることを1画面にまとめる。
 * 会話の指示（apps/worker の engine/prompts.py）と設定の動きのとおりに書く。仕組みを変えたらここも直す。
 * AI の発言なので「必ず」とは書かず、間違えることがあることも同じ画面で伝える
 */
export const AI_PROMISE_TEXT = {
  title: "あなたのAIの約束",
  lead: "あなたのAIは、あなたの代わりにお相手のAIと先に話します。そのときの決まりをまとめました。",
  link: "あなたのAIの約束",
  linkNote: "話すこと・話さないこと・いつでも止められること",
  note: "AIの発言なので、間違えることもあります。気になる発言は、会話の下の「AI の内容を報告する」から知らせてください。",
} as const;

export const AI_PROMISE_SECTION_IDS = ["talk", "never", "decide", "stop"] as const;
export type AiPromiseSectionId = (typeof AI_PROMISE_SECTION_IDS)[number];

export const AI_PROMISE_SECTIONS: readonly {
  id: AiPromiseSectionId;
  title: string;
  items: readonly string[];
}[] = [
  {
    id: "talk",
    title: "話すこと",
    items: [
      "質問票の答えと、プロフィールに書いたことをもとに、あなたの話し方に近づけて話します。",
      "答えに書かれていない事実を聞かれたら、作らずに「本人に聞いてみます」と答えるようにしています。",
    ],
  },
  {
    id: "never",
    title: "話さないこと",
    items: [
      "本名・電話番号・メールアドレス・SNSのID・住所・勤務先の名前は、話さないようにしています。",
      "会う約束や、連絡先の交換はしません。それは、本マッチングのあとに本人どうしで決めます。",
      "会話に出るべきでない内容がないかを毎晩確かめ、見つかったときは、お相手に見せずに会話を止めます。",
    ],
  },
  {
    id: "decide",
    title: "あなたが決めること",
    items: [
      "「いいね」も「見送る」も、決めるのはあなたです。AIがお付き合いを決めることはありません。",
      "見送ったことを、お相手にお知らせすることはありません。",
    ],
  },
  {
    id: "stop",
    title: "いつでも止められること",
    items: [
      `毎晩、新しいお相手を選ぶこと：設定の「${AUTO_MATCHING_TEXT.settingLabel}」をオフにします。`,
      "新しいお相手と話すことすべて：設定の「お相手探しをお休みする」をオンにします。",
      "話している途中の会話：お相手の画面で「見送る」を選びます。",
      "話し方や話す内容：質問票の答えを直すと、あなたのAIに反映されます。",
    ],
  },
];

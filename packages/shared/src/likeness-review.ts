/**
 * 本人らしさの評価（提案への返事のたびに 1〜5 で集める。設計判断 14）が低い人に、
 * 質問票の見直しを勧める（Notion #68・設計判断 92）。Web とアプリのホームで、同じ判定と文言を使う
 */
export const LIKENESS_REVIEW = {
  /** 今のあなたのAIが話した会話への評価を、新しいものから何件見るか */
  recent: 3,
  /** その平均がこれ以下なら勧める（2「あまり自分らしくない」と 3「どちらとも言えない」の間） */
  maxAverage: 2.5,
} as const;

/**
 * 質問票の見直しを勧めるか。
 * ratings は、今のあなたのAIが話した会話への評価（新しいものから。DB の my_recent_likeness_ratings が返す。
 * 質問票を直した後は、あなたのAIを作り直すまで空なので、続けて勧めない）
 */
export function shouldSuggestQuestionnaireReview(ratings: readonly number[]): boolean {
  const recent = ratings.slice(0, LIKENESS_REVIEW.recent);
  if (recent.length === 0) return false;
  const average = recent.reduce((sum, rating) => sum + rating, 0) / recent.length;
  return average <= LIKENESS_REVIEW.maxAverage;
}

/** ホームの案内の文言と、開く質問票の設問（会話スタイルの段と、自己紹介） */
export const QUESTIONNAIRE_REVIEW_TEXT = {
  title: "あなたのAIを、もっとあなたらしくしませんか？",
  body: "最近の会話では、あなたのAIがあまりあなたらしくなかったようです。会話スタイル（口調・メッセージの長さ・絵文字など）や自己紹介を直すと、次の会話からあなたのAIに反映されます。",
  actions: [
    { label: "会話スタイルを見直す", step: "tone" },
    { label: "自己紹介を見直す", step: "self_intro" },
  ],
} as const;

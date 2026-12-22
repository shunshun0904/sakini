/**
 * 条件に合う方と全員組み終えた人への案内（設計判断 245。Web と Expo のホームで共通）。
 * 理由を伝え、本人がゆるめられる条件の設問へ案内する。広げると何人増えるかは出さない
 * （条件を変えながら、ほかの人の年齢などを割り出せないように）
 */
export const NO_CANDIDATES_TEXT = {
  /** 見出し（「今夜もAIがお相手を選びます」の代わり） */
  headline: "新しい方の登録を待っています",
  title: (conversations: number | null) =>
    conversations !== null && conversations > 0
      ? "いまの条件に合う方とは、ひととおりお話ししました"
      : "いまの条件に合う方が、まだいません",
  body: "条件に合う方が新しく登録したら、その夜から、あなたのAIが話し始めます。",
  /** ゆるめられる条件があるとき、行き先の上に出す */
  widen: "条件を少し広げると、早く出会えるかもしれません。",
} as const;

export type WidenAction = { label: string; step: string };

/** お相手の年齢の希望が、もう十分に広いとみなす幅（これより広ければ案内しない） */
const WIDE_AGE_SPAN = 30;

/** 本人の答えのうち、お相手を絞っている条件だけを、直す設問への案内にする（step は設問の ID） */
export function widenActions(
  rows: readonly { question_id: string; answer: unknown }[],
): WidenAction[] {
  const answers = new Map(rows.map((r) => [r.question_id, r.answer]));
  const actions: WidenAction[] = [];
  const range = answers.get("partner_age_range") as { min?: unknown; max?: unknown } | undefined;
  if (
    typeof range?.min === "number" &&
    typeof range.max === "number" &&
    range.max - range.min < WIDE_AGE_SPAN
  ) {
    actions.push({ label: "お相手の年齢を広げる", step: "partner_age_range" });
  }
  if (answers.get("partner_smoking") === "non_smoker_only") {
    actions.push({ label: "お相手のたばこの条件を見直す", step: "partner_smoking" });
  }
  if (answers.get("children_dealbreaker") === true) {
    actions.push({ label: "子どもについての条件を見直す", step: "children_dealbreaker" });
  }
  return actions;
}

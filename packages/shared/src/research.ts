/**
 * 研究・分析への協力（設計判断 147。Notion SAKINI-108）。
 * オーナーの判断（2026-11-28）：利用者どうしのメッセージは使わない／設定で断れる（既定はオン。オフの人の情報は
 * 研究・分析に使わず、個人を特定できない統計には含めることがある）／大学などとの共同研究に備えて、規約と
 * プライバシーポリシーに書いておく。研究に使ってよい人は DB の private.research_participants() で絞る（docs/research.md）
 */

/** 設定の画面（Web とアプリ）とプライバシーポリシーで使う文言 */
export const RESEARCH_TEXT = {
  sectionTitle: "研究・分析",
  settingLabel: "研究・分析への協力",
  settingDescription: "名前やメールアドレスを外して使います",
} as const;

/** プライバシーポリシーの研究・分析の節のアンカー（`/privacy#research`） */
export const RESEARCH_POLICY_ANCHOR = "research";

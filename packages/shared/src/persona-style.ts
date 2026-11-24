/**
 * あなたのAIの話し方（ペルソナの style）の表示名（Web と Expo で共通）。
 * 値は質問票の「話し方」の設問（questionnaire/definition.ts の style の段）と合わせる。
 */
export const PERSONA_STYLE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  tone: { polite: "丁寧語", casual: "くだけた口調", adaptive: "相手に合わせる" },
  message_length: { short: "短め", medium: "ふつう", long: "長め" },
  emoji: { none: "絵文字なし", sometimes: "絵文字ときどき", often: "絵文字多め" },
  humor: { low: "ユーモア控えめ", medium: "ユーモアほどほど", high: "冗談好き" },
};

/** ペルソナの style から、画面に出す話し方の短い説明を並べる（口調・長さ・絵文字・ユーモアの順） */
export function personaStyleLabels(style: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(PERSONA_STYLE_LABELS)
    .map(([key, labels]) => {
      const value = style[key];
      return typeof value === "string" ? labels[value] : undefined;
    })
    .filter((v): v is string => Boolean(v));
}

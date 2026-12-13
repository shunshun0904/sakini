/**
 * あなたのAIの話し方（ペルソナの style）の表示名（Web と Expo で共通）。
 * 値は質問票の「話し方」の設問（questionnaire/definition.ts の style の段）と合わせる。
 */
export const PERSONA_STYLE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  tone: { polite: "丁寧語", casual: "くだけた口調", adaptive: "相手に合わせる" },
  message_length: { short: "短め", medium: "ふつう", long: "長め" },
  emoji: { none: "絵文字なし", sometimes: "絵文字ときどき", often: "絵文字多め" },
  humor: { low: "ユーモア控えめ", medium: "ユーモアほどほど", high: "冗談好き" },
  // 厳密さとノリの段階（質問票の「あなたのAIの答え方」。設計判断 226・230）
  strictness: { strict: "きっちり答える", balanced: "ふつうに答える", playful: "ノリ重視で答える" },
};

/**
 * 厳密さとノリの段階を選んでいないときの段階（ワーカーの DEFAULT_STRICTNESS と合わせる。オーナーの判断
 * 2026-12-13。設計判断 226・230）。人物像の style に段階がなければ、AI はこの段階で話す
 */
export const STRICTNESS_DEFAULT = "balanced";

/** 人物像の style にないとき、AI が実際に使う値（画面にも、その値の説明を出す） */
const PERSONA_STYLE_DEFAULTS: Readonly<Record<string, string>> = {
  strictness: STRICTNESS_DEFAULT,
};

/**
 * ペルソナの style から、画面に出す話し方の短い説明を並べる（口調・長さ・絵文字・ユーモア・答え方の順）。
 * 答え方は、選んでいなければ既定の段階（ふつう）を出す
 */
export function personaStyleLabels(style: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(PERSONA_STYLE_LABELS)
    .map(([key, labels]) => {
      const raw = style[key];
      const known = typeof raw === "string" && Object.prototype.hasOwnProperty.call(labels, raw);
      const value = known ? raw : PERSONA_STYLE_DEFAULTS[key];
      return value === undefined ? undefined : labels[value];
    })
    .filter((v): v is string => Boolean(v));
}

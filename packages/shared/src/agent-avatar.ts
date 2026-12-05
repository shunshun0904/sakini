/**
 * あなたのAIのアバター（設計判断 201。Web とアプリで共通）。
 *
 * 費用をかけず、どこにも送らずに、決まった部品を組み合わせて描く（SVG）。描く図形もここで決め、Web
 * （components/agent-avatar.tsx）とアプリ（components/agent-avatar.tsx）は同じ図形をそのまま描く。
 * - 色・体の形・頭の飾り：利用者ごとに固定（利用者 ID から決める）
 * - 目・口・頬ときらめき・吹き出し：話し方の回答（ペルソナの style。口調・ユーモア・絵文字・長さ）から決める。
 *   回答を直すと表情が変わり、同じ回答で作り直しても同じ見た目になる（見た目のために作り直しを
 *   くり返さないので、Claude の費用が増えない。オーナーの判断 2026-12-05）
 */

/** 体の色（明るい上から、少し濃い下へのグラデーション）と、飾りの色 */
export const AVATAR_PALETTES = [
  { key: "teal", from: "#a7f3e4", to: "#2dd4bf", accent: "#0d9488" },
  { key: "sky", from: "#c7ecfd", to: "#38bdf8", accent: "#0284c7" },
  { key: "lavender", from: "#e4dcff", to: "#a78bfa", accent: "#7c3aed" },
  { key: "mint", from: "#c8f7d8", to: "#4ade80", accent: "#16a34a" },
  { key: "peach", from: "#fed9b5", to: "#fb923c", accent: "#ea580c" },
  { key: "rose", from: "#fed3da", to: "#fb7185", accent: "#e11d48" },
  { key: "lemon", from: "#fdf2a8", to: "#facc15", accent: "#ca8a04" },
  { key: "aqua", from: "#cdf5f9", to: "#22d3ee", accent: "#0891b2" },
] as const;

export type AvatarPaletteKey = (typeof AVATAR_PALETTES)[number]["key"];
export const AVATAR_BODIES = ["round", "mochi", "drop", "squircle"] as const;
export type AvatarBody = (typeof AVATAR_BODIES)[number];
export const AVATAR_CROWNS = ["antenna", "sprout", "halo", "curl", "none"] as const;
export type AvatarCrown = (typeof AVATAR_CROWNS)[number];
export type AvatarEyes = "calm" | "sparkle" | "smile";
export type AvatarMouth = "small" | "smile" | "grin";

export type AgentAvatarSpec = {
  palette: AvatarPaletteKey;
  body: AvatarBody;
  crown: AvatarCrown;
  /** 口調：丁寧語は落ち着いた目、くだけた口調はきらきらの目、相手に合わせるはにっこり閉じた目 */
  eyes: AvatarEyes;
  /** ユーモア：控えめは小さな口、ほどほどは笑った口、冗談好きは大きく開けて笑う口 */
  mouth: AvatarMouth;
  /** 絵文字：ときどき・多めは頬が赤い。多めは、まわりにきらめきも出す */
  blush: boolean;
  sparkles: boolean;
  /** 話の長さ：吹き出しの点の数（短め1・ふつう2・長め3。分からなければ吹き出しを出さない） */
  bubbleDots: 0 | 1 | 2 | 3;
};

/** 文字列から決まる 32 ビットの数（FNV-1a に、偏りを散らす仕上げを足す）。同じ文字列なら、いつでも同じ数 */
export function avatarHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const EYES_BY_TONE: Readonly<Record<string, AvatarEyes>> = {
  polite: "calm",
  casual: "sparkle",
  adaptive: "smile",
};
const MOUTH_BY_HUMOR: Readonly<Record<string, AvatarMouth>> = {
  low: "small",
  medium: "smile",
  high: "grin",
};
const DOTS_BY_LENGTH: Readonly<Record<string, 1 | 2 | 3>> = { short: 1, medium: 2, long: 3 };

/** 決まった値だけを読む（アプリの JavaScript の実行環境でも動く書き方にする） */
function pick(map: Readonly<Record<string, string | number>>, value: unknown) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(map, value)
    ? map[value]
    : undefined;
}

/**
 * アバターの部品を決める。seed は利用者 ID（色・形・頭の飾りを人ごとに固定する）、style はペルソナの style。
 * 知らない値や、まだ決まっていない値は、おだやかな既定の表情にする
 */
export function agentAvatarSpec(
  seed: string,
  style: Readonly<Record<string, unknown>> | null | undefined,
): AgentAvatarSpec {
  const h = avatarHash(seed);
  const s = style ?? {};
  return {
    palette: AVATAR_PALETTES[h % AVATAR_PALETTES.length]!.key,
    body: AVATAR_BODIES[Math.floor(h / 8) % AVATAR_BODIES.length]!,
    crown: AVATAR_CROWNS[Math.floor(h / 32) % AVATAR_CROWNS.length]!,
    eyes: (pick(EYES_BY_TONE, s.tone) as AvatarEyes | undefined) ?? "calm",
    mouth: (pick(MOUTH_BY_HUMOR, s.humor) as AvatarMouth | undefined) ?? "small",
    blush: s.emoji === "sometimes" || s.emoji === "often",
    sparkles: s.emoji === "often",
    bubbleDots: (pick(DOTS_BY_LENGTH, s.message_length) as 1 | 2 | 3 | undefined) ?? 0,
  };
}

/** 塗りの名前。body は体のグラデーション、ほかは colors の色 */
export type AvatarPaint =
  "body" | "accent" | "face" | "white" | "cheek" | "tongue" | "sparkle" | "leaf" | "bubble";

type ShapeStyle = {
  fill: AvatarPaint | "none";
  stroke?: AvatarPaint;
  strokeWidth?: number;
  opacity?: number;
};

/** 描く図形（Web の <svg> とアプリの react-native-svg が、同じ名前の要素でそのまま描く） */
export type AvatarShape =
  | ({ kind: "path"; d: string } & ShapeStyle)
  | ({ kind: "circle"; cx: number; cy: number; r: number } & ShapeStyle)
  | ({ kind: "ellipse"; cx: number; cy: number; rx: number; ry: number } & ShapeStyle);

export type AgentAvatarDrawing = {
  /** 描く範囲（viewBox は 0 0 120 120） */
  size: 120;
  /** 体のグラデーション（左上から右下へ。x1=15% y1=5% x2=85% y2=95%） */
  gradient: { from: string; to: string };
  colors: Readonly<Record<Exclude<AvatarPaint, "body">, string>>;
  /** 描く順（あとのものが上に重なる） */
  shapes: AvatarShape[];
};

/** 体の形と、顔の部品の位置（体ごとに顔の高さが違う） */
const BODY_GEOMETRY: Readonly<
  Record<
    AvatarBody,
    {
      shape: AvatarShape;
      /** 頭のいちばん上（頭の飾りを付ける所） */
      top: number;
      eyeY: number;
      /** 目の、真ん中からの離れ */
      eyeGap: number;
      mouthY: number;
      cheekY: number;
      shine: { cx: number; cy: number; rx: number; ry: number };
    }
  >
> = {
  round: {
    shape: { kind: "circle", cx: 60, cy: 66, r: 38, fill: "body" },
    top: 28,
    eyeY: 64,
    eyeGap: 14,
    mouthY: 78,
    cheekY: 74,
    shine: { cx: 45, cy: 45, rx: 9, ry: 5.5 },
  },
  mochi: {
    shape: {
      kind: "path",
      d: "M60 38 C88 38 104 54 104 76 C104 96 86 106 60 106 C34 106 16 96 16 76 C16 54 32 38 60 38 Z",
      fill: "body",
    },
    top: 38,
    eyeY: 70,
    eyeGap: 16,
    mouthY: 84,
    cheekY: 80,
    shine: { cx: 40, cy: 54, rx: 10, ry: 5 },
  },
  drop: {
    shape: {
      kind: "path",
      d: "M60 24 C70 40 98 52 98 76 C98 96 81 106 60 106 C39 106 22 96 22 76 C22 52 50 40 60 24 Z",
      fill: "body",
    },
    top: 24,
    eyeY: 72,
    eyeGap: 14,
    mouthY: 86,
    cheekY: 82,
    shine: { cx: 44, cy: 62, rx: 7, ry: 5 },
  },
  squircle: {
    shape: {
      kind: "path",
      d: "M46 30 H74 C92 30 98 38 98 56 V82 C98 100 90 106 74 106 H46 C30 106 22 100 22 82 V56 C22 38 28 30 46 30 Z",
      fill: "body",
    },
    top: 30,
    eyeY: 64,
    eyeGap: 15,
    mouthY: 79,
    cheekY: 75,
    shine: { cx: 40, cy: 44, rx: 9, ry: 5 },
  },
};

const n = (value: number) => Math.round(value * 100) / 100;

function crownShapes(crown: AvatarCrown, top: number): AvatarShape[] {
  const t = top;
  switch (crown) {
    case "antenna":
      return [
        {
          kind: "path",
          d: `M60 ${n(t + 2)} L60 ${n(t - 11)}`,
          fill: "none",
          stroke: "accent",
          strokeWidth: 3,
        },
        { kind: "circle", cx: 60, cy: n(t - 14), r: 4.5, fill: "accent" },
        { kind: "circle", cx: 58.6, cy: n(t - 15.4), r: 1.4, fill: "white", opacity: 0.8 },
      ];
    case "sprout":
      return [
        {
          kind: "path",
          d: `M60 ${n(t + 2)} L60 ${n(t - 4)}`,
          fill: "none",
          stroke: "leaf",
          strokeWidth: 2.5,
        },
        {
          kind: "path",
          d: `M60 ${n(t - 3)} C55 ${n(t - 12)} 45 ${n(t - 15)} 40 ${n(t - 11)} C44 ${n(t - 5)} 52 ${n(t - 3)} 60 ${n(t - 3)} Z`,
          fill: "leaf",
        },
        {
          kind: "path",
          d: `M60 ${n(t - 3)} C64 ${n(t - 14)} 74 ${n(t - 19)} 80 ${n(t - 15)} C77 ${n(t - 8)} 68 ${n(t - 4)} 60 ${n(t - 3)} Z`,
          fill: "leaf",
        },
      ];
    case "halo":
      return [
        {
          kind: "ellipse",
          cx: 60,
          cy: n(t - 9),
          rx: 17,
          ry: 4.5,
          fill: "none",
          stroke: "sparkle",
          strokeWidth: 3,
        },
      ];
    case "curl":
      return [
        {
          kind: "path",
          d: `M60 ${n(t + 2)} C54 ${n(t - 6)} 57 ${n(t - 15)} 65 ${n(t - 13)} C70 ${n(t - 12)} 70 ${n(t - 6)} 65 ${n(t - 5)}`,
          fill: "none",
          stroke: "accent",
          strokeWidth: 3,
        },
      ];
    default:
      return [];
  }
}

function eyeShapes(eyes: AvatarEyes, x: number, y: number): AvatarShape[] {
  switch (eyes) {
    case "sparkle":
      return [
        { kind: "circle", cx: x, cy: y, r: 6, fill: "face" },
        { kind: "circle", cx: n(x + 2), cy: n(y - 2.2), r: 2.2, fill: "white" },
        { kind: "circle", cx: n(x - 1.8), cy: n(y + 2), r: 1, fill: "white" },
      ];
    case "smile":
      return [
        {
          kind: "path",
          d: `M${n(x - 5)} ${n(y + 1.5)} Q${n(x)} ${n(y - 4.5)} ${n(x + 5)} ${n(y + 1.5)}`,
          fill: "none",
          stroke: "face",
          strokeWidth: 3,
        },
      ];
    default:
      return [
        { kind: "ellipse", cx: x, cy: y, rx: 3.6, ry: 4.6, fill: "face" },
        { kind: "circle", cx: n(x + 1.2), cy: n(y - 1.6), r: 1.3, fill: "white" },
      ];
  }
}

function mouthShapes(mouth: AvatarMouth, y: number): AvatarShape[] {
  switch (mouth) {
    case "grin":
      return [
        {
          kind: "path",
          d: `M51 ${n(y - 2)} Q60 ${n(y + 13)} 69 ${n(y - 2)} Z`,
          fill: "face",
          stroke: "face",
          strokeWidth: 1.5,
        },
        { kind: "ellipse", cx: 60, cy: n(y + 4.6), rx: 4, ry: 2.4, fill: "tongue" },
      ];
    case "smile":
      return [
        {
          kind: "path",
          d: `M52 ${n(y - 1)} Q60 ${n(y + 7)} 68 ${n(y - 1)}`,
          fill: "none",
          stroke: "face",
          strokeWidth: 3,
        },
      ];
    default:
      return [
        {
          kind: "path",
          d: `M56 ${n(y)} Q60 ${n(y + 3.5)} 64 ${n(y)}`,
          fill: "none",
          stroke: "face",
          strokeWidth: 2.8,
        },
      ];
  }
}

/** 4つの角のきらめき（中心 x, y、大きさ s） */
function sparklePath(x: number, y: number, s: number): string {
  const k = s * 0.18;
  return [
    `M${n(x)} ${n(y - s)}`,
    `Q${n(x + k)} ${n(y - k)} ${n(x + s)} ${n(y)}`,
    `Q${n(x + k)} ${n(y + k)} ${n(x)} ${n(y + s)}`,
    `Q${n(x - k)} ${n(y + k)} ${n(x - s)} ${n(y)}`,
    `Q${n(x - k)} ${n(y - k)} ${n(x)} ${n(y - s)} Z`,
  ].join(" ");
}

function bubbleShapes(dots: 1 | 2 | 3): AvatarShape[] {
  const shapes: AvatarShape[] = [
    {
      kind: "path",
      d: "M93 14 H105 Q114 14 114 23 Q114 32 105 32 H95 L87 38 L89 31.5 Q84 29 84 23 Q84 14 93 14 Z",
      fill: "bubble",
      stroke: "accent",
      strokeWidth: 1.6,
    },
  ];
  const start = 99 - ((dots - 1) * 6.5) / 2;
  for (let i = 0; i < dots; i += 1) {
    shapes.push({ kind: "circle", cx: n(start + i * 6.5), cy: 23, r: 2.1, fill: "accent" });
  }
  return shapes;
}

/**
 * アバターの図形を作る。compact は小さく出すとき（会話の横など）で、吹き出しときらめきを省く
 * （小さいと見分けられず、顔が見えにくくなるため）
 */
export function agentAvatarDrawing(
  spec: AgentAvatarSpec,
  options: { compact?: boolean } = {},
): AgentAvatarDrawing {
  const palette = AVATAR_PALETTES.find((p) => p.key === spec.palette) ?? AVATAR_PALETTES[0];
  const body = BODY_GEOMETRY[spec.body] ?? BODY_GEOMETRY.round;
  const shapes: AvatarShape[] = [
    // 足もとの影
    { kind: "ellipse", cx: 60, cy: 111, rx: 26, ry: 4, fill: "accent", opacity: 0.2 },
    ...crownShapes(spec.crown, body.top),
    // 体（明るい面の上でも形が分かるよう、薄い縁を付ける）
    { ...body.shape, stroke: "accent", strokeWidth: 1.5 },
    { kind: "ellipse", ...body.shine, fill: "white", opacity: 0.55 },
  ];
  if (spec.blush) {
    for (const side of [-1, 1]) {
      shapes.push({
        kind: "ellipse",
        cx: n(60 + side * (body.eyeGap + 8)),
        cy: body.cheekY,
        rx: 5.5,
        ry: 3.2,
        fill: "cheek",
        opacity: 0.55,
      });
    }
  }
  shapes.push(
    ...eyeShapes(spec.eyes, 60 - body.eyeGap, body.eyeY),
    ...eyeShapes(spec.eyes, 60 + body.eyeGap, body.eyeY),
    ...mouthShapes(spec.mouth, body.mouthY),
  );
  if (!options.compact) {
    if (spec.sparkles) {
      shapes.push(
        { kind: "path", d: sparklePath(17, 40, 6), fill: "sparkle" },
        { kind: "path", d: sparklePath(105, 62, 4.5), fill: "sparkle" },
        { kind: "path", d: sparklePath(18, 96, 4), fill: "sparkle" },
      );
    }
    if (spec.bubbleDots > 0) shapes.push(...bubbleShapes(spec.bubbleDots as 1 | 2 | 3));
  }
  return {
    size: 120,
    gradient: { from: palette.from, to: palette.to },
    colors: {
      accent: palette.accent,
      face: "#22292d",
      white: "#ffffff",
      cheek: "#f43f5e",
      tongue: "#fb7185",
      sparkle: "#f59e0b",
      leaf: "#22c55e",
      bubble: "#ffffff",
    },
    shapes,
  };
}

/**
 * 生まれたときのあいさつ（あなたのAIの画面で、アバターの吹き出しに出す）。
 * 口調で言い方、話の長さで文の数、絵文字の使い方で絵文字を変える（Claude は呼ばない）
 */
export function agentGreeting(style: Readonly<Record<string, unknown>> | null | undefined): string {
  const s = style ?? {};
  const lines =
    s.tone === "casual"
      ? ["やっほー！あなたのAIだよ。", "よろしくね！", "いい人と、たくさん話してくるね！"]
      : s.tone === "adaptive"
        ? [
            "はじめまして！あなたのAIです。",
            "よろしくお願いします。",
            "お相手に合わせて、あなたらしくお話ししますね。",
          ]
        : [
            "はじめまして。あなたのAIです。",
            "よろしくお願いします。",
            "あなたの代わりに、すてきなお相手とお話ししてきますね。",
          ];
  const count = s.message_length === "short" ? 1 : s.message_length === "long" ? 3 : 2;
  const text = lines.slice(0, count).join("");
  if (s.emoji === "often") return `${text}✨😊`;
  if (s.emoji === "sometimes") return `${text}😊`;
  return text;
}

/**
 * あなたのAIを作っている間の演出（Web とアプリ）。押してから実際にできるまで、段を順に進める。
 * 早くできても最短 minMs は見せ、遅いときは最後の段のまま待つ（作るのは Claude で、数秒〜十数秒かかる）
 */
export const AGENT_BIRTH_TEXT = {
  creating: "あなたのAIを作っています…",
  recreating: "あなたのAIを作り直しています…",
  steps: ["回答を読んでいます", "話し方を決めています", "自己紹介を書いています", "仕上げています"],
  /** 段を進める間隔 */
  stepMs: 1300,
  /** 演出を見せる最短の時間（端末の「動きを減らす」がオンなら待たない） */
  minMs: 3000,
  born: "あなたのAIができました！",
  /** アバターの読み上げ */
  avatarLabel: "あなたのAIのアバター",
} as const;

/** 演出を始めてからの時間で、いま見せる段（最後の段で止まる） */
export function agentBirthStep(elapsedMs: number): number {
  const index = Math.floor(Math.max(0, elapsedMs) / AGENT_BIRTH_TEXT.stepMs);
  return Math.min(index, AGENT_BIRTH_TEXT.steps.length - 1);
}

/**
 * あなたのAIの設定の文章（人物像）の折りたたみ（オーナーの判断 2026-12-05）。
 * 長いので、はじめは最初の数行だけを見せ、「続きを読む」で全部を開く
 */
export const PERSONA_TEXT_FOLD = {
  lines: 3,
  /** これより短い文章は畳まない（3行に収まる長さ。アプリは文字の数で決める） */
  minChars: 60,
  more: "続きを読む",
  less: "閉じる",
} as const;

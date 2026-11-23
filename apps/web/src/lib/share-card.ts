/**
 * 「あなたのAI」のサンプル会話をシェアする画像の配置（描画はブラウザの Canvas で行う）。
 * 文字の幅の測り方を外から渡すので、Canvas がなくても単体テストできる。
 */

export type ShareFormat = "story" | "post";

/** ストーリーズ向け（9:16）と投稿向け（4:5） */
export const SHARE_SIZES: Record<ShareFormat, { width: number; height: number; label: string }> = {
  story: { width: 1080, height: 1920, label: "ストーリーズ向け（9:16）" },
  post: { width: 1080, height: 1350, label: "投稿向け（4:5）" },
};

/** 文字の幅を測る（Canvas の measureText を渡す） */
export type Measure = (text: string, font: string) => number;

/** 行の先頭に来ないようにする文字（句読点や閉じかっこ） */
const NO_LINE_START = new Set([
  ..."、。，．,.）」』】〉》!?！？ー…ゃゅょっぁぃぅぇぉャュョッァィゥェォ",
]);

/** 文を区切りに分ける（単語の切れ目で改行するため） */
export type Segment = (text: string) => string[];

/** 1文字ずつ区切る（英数字の続きはひとまとまり）。単語区切りが使えない環境で使う */
export const segmentByChar: Segment = (text) => text.match(/[A-Za-z0-9@#:/._%+-]+|\s+|./gu) ?? [];

/** ブラウザの日本語の単語区切り（Intl.Segmenter）。使えなければ1文字ずつ */
export function defaultSegment(): Segment {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
    return (text) => Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return segmentByChar;
}

/**
 * 日本語の文を、幅に収まるように行に分ける（単語の途中では切らない）。
 * 句読点や閉じかっこが行の先頭に来るときは、前の行の終わりにぶら下げる。
 * 1語が1行に入らないときだけ、その語を1文字ずつに分ける。
 */
export function wrapText(
  text: string,
  maxWidth: number,
  font: string,
  measure: Measure,
  segment: Segment = segmentByChar,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    const tokens = segment(paragraph).flatMap((token) =>
      measure(token, font) > maxWidth ? [...token] : [token],
    );
    let line = "";
    for (const token of tokens) {
      const candidate = line + token;
      if (line === "" || measure(candidate, font) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (NO_LINE_START.has(token)) {
        lines.push(candidate);
        line = "";
        continue;
      }
      lines.push(line.trimEnd());
      line = token.trimStart();
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** 行が多すぎるときは、最後の行を「…」で終える */
export function clampLines(
  lines: readonly string[],
  maxLines: number,
  maxWidth: number,
  font: string,
  measure: Measure,
): string[] {
  if (lines.length <= maxLines) return [...lines];
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1] ?? "";
  while (last.length > 0 && measure(`${last}…`, font) > maxWidth) {
    last = last.slice(0, -1);
  }
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

export type ShareMessage = { speaker: "a" | "b"; content: string };

export type Bubble = {
  speaker: "a" | "b";
  lines: string[];
  /** 吹き出しの上端（会話の欄の中での位置） */
  top: number;
  width: number;
  height: number;
};

/** 吹き出しの寸法（1080px 幅の画像で使う値） */
export const BUBBLE = {
  font: 34,
  lineHeight: 52,
  paddingX: 32,
  paddingY: 22,
  gap: 26,
  label: 26,
  labelGap: 10,
  maxLines: 6,
} as const;

/**
 * 会話の吹き出しを、決まった高さに入るだけ並べる（最初の数往復）。
 * 2つ目までは必ず入れ、入らない吹き出しはそこで打ち切る。
 */
export function layoutBubbles({
  messages,
  maxBubbleWidth,
  areaHeight,
  font,
  measure,
  segment = segmentByChar,
}: {
  messages: readonly ShareMessage[];
  maxBubbleWidth: number;
  areaHeight: number;
  font: string;
  measure: Measure;
  segment?: Segment;
}): Bubble[] {
  const textWidth = maxBubbleWidth - BUBBLE.paddingX * 2;
  const bubbles: Bubble[] = [];
  let top = 0;
  for (const message of messages) {
    const lines = clampLines(
      wrapText(message.content, textWidth, font, measure, segment),
      BUBBLE.maxLines,
      textWidth,
      font,
      measure,
    );
    const widest = Math.max(...lines.map((l) => measure(l, font)), 0);
    const width = Math.min(maxBubbleWidth, Math.ceil(widest) + BUBBLE.paddingX * 2);
    const height = lines.length * BUBBLE.lineHeight + BUBBLE.paddingY * 2;
    const blockHeight = BUBBLE.label + BUBBLE.labelGap + height;
    if (bubbles.length >= 2 && top + blockHeight > areaHeight) break;
    bubbles.push({
      speaker: message.speaker,
      lines,
      top: top + BUBBLE.label + BUBBLE.labelGap,
      width,
      height,
    });
    top += blockHeight + BUBBLE.gap;
  }
  return bubbles;
}

/**
 * ニックネームを載せないときは、会話の本文の中の名前も「○○」に伏せる。
 * 1文字のニックネームは、ふつうの文字まで伏せないよう「◯◯さん」「◯◯の代わり」の形だけを伏せる。
 */
export function maskNickname(text: string, nickname: string | null | undefined): string {
  const name = nickname?.trim();
  if (!name) return text;
  if ([...name].length >= 2) return text.replaceAll(name, "○○");
  return text.replaceAll(`${name}さん`, "○○さん").replaceAll(`${name}の代わり`, "○○の代わり");
}

/** 画像に出す、あなたのAIの呼び方 */
export function myAiLabel(nickname: string | null | undefined, showNickname: boolean): string {
  const name = nickname?.trim();
  return showNickname && name ? `${name}のAI` : "わたしのAI";
}

/** 画像の下に出すサイトの名前（例：sakini.jp） */
export function siteHost(siteUrl: string): string {
  try {
    return new URL(siteUrl).host;
  } catch {
    return siteUrl;
  }
}

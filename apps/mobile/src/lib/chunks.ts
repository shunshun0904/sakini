/**
 * 長い値を、決まった文字数以下に分ける（端末の安全な保存先は、1つの値の大きさに上限があるため）。
 * サロゲートペア（絵文字など）の途中では切らない。
 */
export function splitIntoChunks(value: string, maxLength: number): string[] {
  if (maxLength < 2) throw new Error("maxLength must be at least 2");
  if (value === "") return [""];
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + maxLength, value.length);
    const last = value.charCodeAt(end - 1);
    // 上位サロゲートで終わるときは、その手前で切る（次の塊にペアごと入れる）
    if (end < value.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks;
}

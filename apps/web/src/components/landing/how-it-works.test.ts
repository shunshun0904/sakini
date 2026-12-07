import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOW_IT_WORKS_IMAGE_SIZE, HOW_IT_WORKS_STEP_IDS } from "@sakini/shared";
import { describe, expect, it } from "vitest";

const WEB_IMAGES = fileURLToPath(new URL("../../assets/how-it-works/", import.meta.url));
const APP_IMAGES = fileURLToPath(
  new URL("../../../../mobile/assets/how-it-works/", import.meta.url),
);

/** webp の幅と高さ（RIFF の見出しのあとのチャンクから読む） */
function webpSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
  expect(bytes.toString("ascii", 8, 12)).toBe("WEBP");
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    // 非可逆：フレームの見出し（3バイト）と開始の印（3バイト）のあと、幅と高さが14ビットずつ
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    // 可逆：印（1バイト）のあと、幅−1 と高さ−1 が14ビットずつ
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    // 拡張：幅−1 と高さ−1 が3バイトずつ
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  throw new Error(`知らない webp のチャンク：${chunk}`);
}

describe("マッチングまでの流れの絵（設計判断 221）", () => {
  it.each(HOW_IT_WORKS_STEP_IDS)("%s：Web とアプリに同じ画像があり、大きさは 1200×896", (id) => {
    const web = readFileSync(`${WEB_IMAGES}${id}.webp`);
    const app = readFileSync(`${APP_IMAGES}${id}.webp`);
    // 片方だけ差し替えると、Web とアプリで絵が食い違う
    expect(web.equals(app)).toBe(true);
    expect(webpSize(web)).toEqual(HOW_IT_WORKS_IMAGE_SIZE);
    // 1枚が大きすぎると、トップが重くなる（いまは 30〜40KB）
    expect(web.byteLength).toBeLessThan(120 * 1024);
  });
});

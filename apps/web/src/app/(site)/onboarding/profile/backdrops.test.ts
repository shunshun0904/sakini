import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BACKDROPS } from "@sakini/shared";
import { describe, expect, it } from "vitest";

const WEB_BACKDROPS = fileURLToPath(new URL("../../../../../public/backdrops/", import.meta.url));
const APP_BACKDROPS = fileURLToPath(
  new URL("../../../../../../mobile/assets/backdrops/", import.meta.url),
);
const NAMES = [...BACKDROPS.female, ...BACKDROPS.male];

/** JPEG の見出しを画像のデータ（SOS）の手前まで読み、印の種類と幅・高さを返す */
function jpegInfo(bytes: Buffer): { width: number; height: number; markers: number[] } {
  expect(bytes.readUInt16BE(0)).toBe(0xffd8);
  const markers: number[] = [];
  let width = 0;
  let height = 0;
  let at = 2;
  while (at < bytes.length) {
    expect(bytes.readUInt8(at)).toBe(0xff);
    const marker = bytes.readUInt8(at + 1);
    markers.push(marker);
    if (marker === 0xda) break;
    if (marker === 0xc0 || marker === 0xc2) {
      // SOF0（ベースライン）・SOF2（プログレッシブ）：長さ（2バイト）と精度（1バイト）のあと、高さと幅が2バイトずつ
      height = bytes.readUInt16BE(at + 5);
      width = bytes.readUInt16BE(at + 7);
    }
    // 印（2バイト）のあとの長さは、長さ自身の2バイトを含む
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return { width, height, markers };
}

describe("質問票の背景のシャボン玉の写真（設計判断 136・173・223）", () => {
  it("Web とアプリの画像は、共有の BACKDROPS の名前の画像ちょうど（足し忘れ・外した画像の消し忘れを防ぐ）", () => {
    const expected = NAMES.map((name) => `${name}.jpg`).sort();
    // .DS_Store などの隠しファイルは数えない
    const files = (dir: string) =>
      readdirSync(dir)
        .filter((file) => !file.startsWith("."))
        .sort();
    expect(files(WEB_BACKDROPS)).toEqual(expected);
    expect(files(APP_BACKDROPS)).toEqual(expected);
  });

  it.each(NAMES)(
    "%s：Web とアプリで同じ画像で、240×240、位置情報などのメタデータがない",
    (name) => {
      const web = readFileSync(`${WEB_BACKDROPS}${name}.jpg`);
      const app = readFileSync(`${APP_BACKDROPS}${name}.jpg`);
      // 片方だけ差し替えると、Web とアプリで写真が食い違う
      expect(web.equals(app)).toBe(true);
      const { width, height, markers } = jpegInfo(web);
      expect({ width, height }).toEqual({ width: 240, height: 240 });
      // Exif・XMP・ICC など（APP1〜15）とコメント（COM）を残さない。APP0（JFIF の見出し）はよい
      const metadata = markers.filter(
        (marker) => (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe,
      );
      expect(metadata.map((marker) => marker.toString(16))).toEqual([]);
      // 玉は小さく、ぼかしてあるので、1枚は数KB（いまは 4〜6KB）
      expect(web.byteLength).toBeLessThan(12 * 1024);
    },
  );
});

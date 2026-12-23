import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WEB_ICONS = fileURLToPath(new URL("../../../assets/login/", import.meta.url));
const APP_ICONS = fileURLToPath(new URL("../../../../../mobile/assets/login/", import.meta.url));

/** 名前と、1辺の大きさ（どれも正方形。画面では LINE 44・Google 20・Facebook 24・X 20 で出す） */
const ICONS = [
  ["line", 132],
  ["google", 60],
  ["facebook", 96],
  ["x-black", 80],
  ["x-white", 80],
] as const;

/** png の幅と高さ（最初のチャンク IHDR から読む） */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.toString("latin1", 1, 4)).toBe("PNG");
  expect(bytes.toString("latin1", 12, 16)).toBe("IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe("ログインのボタンの公式のアイコン（設計判断 261・262）", () => {
  it.each(ICONS)("%s：Web とアプリに同じ画像があり、%d px の正方形で、軽い", (name, side) => {
    const web = readFileSync(`${WEB_ICONS}${name}.png`);
    const app = readFileSync(`${APP_ICONS}${name}.png`);
    // 片方だけ差し替えると、Web とアプリで絵が食い違う
    expect(web.equals(app)).toBe(true);
    expect(pngSize(web)).toEqual({ width: side, height: side });
    expect(web.byteLength).toBeLessThan(5 * 1024);
  });

  it("LINE のアイコンは、LINE が配る画像（iOS 44dp の3倍の line_132.png）そのまま", () => {
    const bytes = readFileSync(`${WEB_ICONS}line.png`);
    expect(createHash("sha1").update(bytes).digest("hex")).toBe(
      "59fcfd5f16b6c2cc84ffa410f358a598daa44eb5",
    );
  });
});

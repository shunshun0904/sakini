import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BACKDROPS } from "@sakini/shared";
import { describe, expect, it } from "vitest";

const PUBLIC_BACKDROPS = fileURLToPath(
  new URL("../../../../../public/backdrops/", import.meta.url),
);

describe("質問票の背景のシャボン玉の写真（設計判断 136・173）", () => {
  it("共有の BACKDROPS の名前には、すべて public/backdrops の画像がある（足し忘れを防ぐ）", () => {
    for (const name of [...BACKDROPS.female, ...BACKDROPS.male]) {
      expect(existsSync(`${PUBLIC_BACKDROPS}${name}.jpg`), name).toBe(true);
    }
  });
});

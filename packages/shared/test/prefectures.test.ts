import { describe, expect, it } from "vitest";
import {
  DEFAULT_SERVICE_AREA,
  PREFECTURE_CODES,
  formatServiceArea,
  isNationwide,
} from "../src/constants/prefectures";

describe("提供エリア", () => {
  it("初期値は全国（47都道府県）", () => {
    expect(DEFAULT_SERVICE_AREA).toHaveLength(47);
    expect(isNationwide(DEFAULT_SERVICE_AREA)).toBe(true);
    expect(formatServiceArea(DEFAULT_SERVICE_AREA)).toBe("全国");
  });

  it("1つでも欠けていれば全国ではなく、都道府県の名前を並べる", () => {
    const withoutOsaka = PREFECTURE_CODES.filter((code) => code !== "27");
    expect(isNationwide(withoutOsaka)).toBe(false);
    expect(formatServiceArea(["13", "14"])).toBe("東京都・神奈川県");
  });

  it("不明なコードは表示しない", () => {
    expect(formatServiceArea(["13", "99"])).toBe("東京都");
  });
});

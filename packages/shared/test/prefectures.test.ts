import { describe, expect, it } from "vitest";
import {
  DEFAULT_SERVICE_AREA,
  PREFECTURE_CODES,
  formatServiceArea,
  isNationwide,
  serviceAreaLead,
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

  it("お住まいの画面の説明：全国のときは、日本国内にお住まいの方が対象だと書く（設計判断 184）", () => {
    expect(serviceAreaLead(DEFAULT_SERVICE_AREA)).toBe(
      "日本国内にお住まいの方なら、全国どこでもご利用いただけます。お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。",
    );
    expect(serviceAreaLead(["13", "14"])).toBe(
      "現在の提供エリアは東京都・神奈川県です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。",
    );
  });
});

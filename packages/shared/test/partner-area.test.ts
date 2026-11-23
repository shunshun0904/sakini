import { describe, expect, it } from "vitest";
import { PREFECTURE_CODES } from "../src/constants/prefectures";
import {
  PREFECTURE_REGIONS,
  describePrefectures,
  matchingPartnerAreaPreset,
  neighborPrefectures,
  partnerAreaFor,
  regionOf,
} from "../src/partner-area";

const ALL = PREFECTURE_CODES;

describe("地方区分", () => {
  it("47都道府県がちょうど1つずつ、どこかの地方に入る", () => {
    const codes = PREFECTURE_REGIONS.flatMap((r) => r.codes);
    expect(codes).toHaveLength(47);
    expect(new Set(codes).size).toBe(47);
    expect([...codes].sort()).toEqual([...ALL]);
  });

  it("東京都は関東、沖縄県は九州・沖縄", () => {
    expect(regionOf("13")?.name).toBe("関東");
    expect(regionOf("47")?.name).toBe("九州・沖縄");
    expect(regionOf(null)).toBeUndefined();
  });
});

describe("となりの都道府県", () => {
  it("お互いに「となり」になっている（片方だけの関係がない）", () => {
    for (const code of ALL) {
      for (const n of neighborPrefectures(code)) {
        expect(neighborPrefectures(n)).toContain(code);
      }
      expect(neighborPrefectures(code)).not.toContain(code);
    }
  });

  it("陸で接する県の数が、公表されている数と合う（長野8、埼玉・岐阜7、福島・三重・京都6、長崎1、沖縄0）", () => {
    expect(neighborPrefectures("20")).toHaveLength(8);
    expect(neighborPrefectures("11")).toHaveLength(7);
    expect(neighborPrefectures("21")).toHaveLength(7);
    expect(neighborPrefectures("07")).toHaveLength(6);
    expect(neighborPrefectures("24")).toHaveLength(6);
    expect(neighborPrefectures("26")).toHaveLength(6);
    expect(neighborPrefectures("42")).toEqual(["41"]);
    expect(neighborPrefectures("47")).toEqual([]);
  });

  it("東京都のとなりは、埼玉・千葉・神奈川・山梨", () => {
    expect(neighborPrefectures("13")).toEqual(["11", "12", "14", "19"]);
  });

  it("橋やトンネルでつながる県も「となり」に入る", () => {
    expect(neighborPrefectures("01")).toEqual(["02"]); // 青函トンネル
    expect(neighborPrefectures("12")).toContain("14"); // 東京湾アクアライン
    expect(neighborPrefectures("28")).toContain("36"); // 明石海峡大橋・大鳴門橋
    expect(neighborPrefectures("33")).toContain("37"); // 瀬戸大橋（井島でも接する）
    expect(neighborPrefectures("34")).toContain("38"); // しまなみ海道
    expect(neighborPrefectures("35")).toContain("40"); // 関門橋・関門トンネル
  });

  it("不明なコードは空", () => {
    expect(neighborPrefectures("99")).toEqual([]);
    expect(neighborPrefectures(null)).toEqual([]);
  });
});

describe("まとめて選ぶ範囲", () => {
  it("東京都に住んでいる人の範囲", () => {
    expect(partnerAreaFor("home", "13", ALL)).toEqual(["13"]);
    expect(partnerAreaFor("nearby", "13", ALL)).toEqual(["11", "12", "13", "14", "19"]);
    expect(partnerAreaFor("region", "13", ALL)).toEqual(["08", "09", "10", "11", "12", "13", "14"]);
    expect(partnerAreaFor("all", "13", ALL)).toHaveLength(47);
  });

  it("提供エリアが絞られているときは、その中だけ", () => {
    const area = ["11", "12", "13", "14"];
    expect(partnerAreaFor("nearby", "13", area)).toEqual(["11", "12", "13", "14"]);
    expect(partnerAreaFor("all", "13", area)).toEqual(area);
    expect(partnerAreaFor("nearby", "27", area)).toEqual([]);
  });

  it("住んでいる都道府県が分からなければ、全国のほかは空", () => {
    expect(partnerAreaFor("nearby", null, ALL)).toEqual([]);
    expect(partnerAreaFor("all", null, ALL)).toHaveLength(47);
  });

  it("今の選択がどの範囲と同じかを返す（選び方の順番や重複は気にしない）", () => {
    expect(matchingPartnerAreaPreset(["19", "13", "14", "12", "11"], "13", ALL)).toBe("nearby");
    expect(matchingPartnerAreaPreset(["13", "14"], "13", ALL)).toBeNull();
    expect(matchingPartnerAreaPreset([], "13", ALL)).toBeNull();
    expect(matchingPartnerAreaPreset([...ALL], "13", ALL)).toBe("all");
    // 沖縄県はとなりがないので、「住んでいる都道府県」と「となりまで」が同じ。狭い方を返す
    expect(matchingPartnerAreaPreset(["47"], "47", ALL)).toBe("home");
  });
});

describe("選んだ都道府県の短い説明", () => {
  it("全国、少なければ名前を並べ、多ければ「ほか◯件」", () => {
    expect(describePrefectures([...ALL])).toBe("全国");
    expect(describePrefectures(["14", "13"])).toBe("東京都・神奈川県");
    expect(describePrefectures(["08", "09", "10", "11", "12", "13", "14", "19"])).toBe(
      "茨城県・栃木県・群馬県・埼玉県・千葉県・東京都 ほか2件",
    );
  });
});

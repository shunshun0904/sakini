import { describe, expect, it } from "vitest";
import {
  BETA_LAUNCH_AREA,
  DEFAULT_SERVICE_AREA,
  areaStepLead,
  betaLaunchAreaNote,
  isInBetaLaunchArea,
  isOutsideServiceArea,
  outsideAreaNote,
  prefectureName,
  serviceAreaLabel,
} from "../src";

describe("β版を始める地域（設計判断 142）", () => {
  it("首都圏の1都3県（埼玉・千葉・東京・神奈川）", () => {
    expect(BETA_LAUNCH_AREA.prefectures.map((code) => prefectureName(code))).toEqual([
      "埼玉県",
      "千葉県",
      "東京都",
      "神奈川県",
    ]);
    expect(isInBetaLaunchArea("13")).toBe(true);
    expect(isInBetaLaunchArea("14")).toBe(true);
    expect(isInBetaLaunchArea("10")).toBe(false); // 群馬県は入らない
    expect(isInBetaLaunchArea("27")).toBe(false);
    expect(isInBetaLaunchArea(null)).toBe(false);
  });

  it("ホームの一文：首都圏の外なら、その地域は人が集まりしだい始めると添える", () => {
    expect(betaLaunchAreaNote("13")).toBe("β版は首都圏（東京・神奈川・埼玉・千葉）から始めます。");
    expect(betaLaunchAreaNote(null)).toBe("β版は首都圏（東京・神奈川・埼玉・千葉）から始めます。");
    expect(betaLaunchAreaNote("27")).toBe(
      "β版は首都圏（東京・神奈川・埼玉・千葉）から始めます。大阪府では、登録した人が集まりしだい始めます。",
    );
  });

  it("居住地の画面の説明：事前登録の間は始める地域を、地域を絞っているときは待機リストを案内する", () => {
    expect(areaStepLead(DEFAULT_SERVICE_AREA, "prelaunch")).toBe(
      "事前登録は全国で受け付けています。β版は首都圏（東京・神奈川・埼玉・千葉）から始めます。ほかの地域は、登録した人が集まった地域から順に始めます。お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。",
    );
    expect(areaStepLead(DEFAULT_SERVICE_AREA, "live")).toBe(
      "全国どこにお住まいでもご利用いただけます。お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。",
    );
    expect(areaStepLead(DEFAULT_SERVICE_AREA, null)).toMatch(/^全国どこにお住まいでも/);
    // β版で提供エリアを首都圏にしたあと
    expect(areaStepLead(BETA_LAUNCH_AREA.prefectures, "beta")).toBe(
      "現在の提供エリアは埼玉県・千葉県・東京都・神奈川県です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。",
    );
  });
});

describe("提供エリアの外の人（設計判断 144）", () => {
  const metro = BETA_LAUNCH_AREA.prefectures;

  it("居住地が提供エリアの外かを見る（居住地がまだ・提供エリアを読めないときは外にしない）", () => {
    expect(isOutsideServiceArea("27", metro)).toBe(true);
    expect(isOutsideServiceArea("13", metro)).toBe(false);
    expect(isOutsideServiceArea("27", DEFAULT_SERVICE_AREA)).toBe(false);
    expect(isOutsideServiceArea(null, metro)).toBe(false);
    expect(isOutsideServiceArea("27", [])).toBe(false);
  });

  it("提供エリアが1都3県なら「首都圏」と書き、ほかは都道府県を並べる", () => {
    expect(serviceAreaLabel(["13", "14", "11", "12"])).toBe("首都圏（東京・神奈川・埼玉・千葉）");
    expect(serviceAreaLabel([...metro, "27"])).toBe("埼玉県・千葉県・東京都・神奈川県・大阪府");
    expect(serviceAreaLabel(DEFAULT_SERVICE_AREA)).toBe("全国");
  });

  it("外の人への一文は、いまの提供エリアと、その地域で始める時期を伝える", () => {
    expect(outsideAreaNote("27", metro)).toBe(
      "いまは首都圏（東京・神奈川・埼玉・千葉）で、AIマッチングをしています。大阪府では、登録した人が集まりしだい始めます。",
    );
  });
});

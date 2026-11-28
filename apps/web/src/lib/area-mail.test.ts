import { describe, expect, it } from "vitest";
import { areaStartedMail } from "./area-mail";

describe("提供エリアを広げたときの、利用中の人へのお知らせ（設計判断 144）", () => {
  it("住んでいる地域で始めたことと、今夜から話し始めることを伝える", () => {
    const mail = areaStartedMail({
      displayName: "ひより",
      prefecture: "27",
      serviceArea: ["11", "12", "13", "14", "27"],
      siteUrl: "https://sakini.example",
    });
    expect(mail.subject).toBe("【Sakini】お住まいの地域でAIマッチングを始めました");
    expect(mail.text).toMatch(/^ひよりさん\n/);
    expect(mail.text).toContain("大阪府で、SakiniのAIマッチングを始めました。");
    expect(mail.text).toContain("今夜から、あなたのAIがお相手のAIと話し始めます");
    expect(mail.text).toContain("現在の提供エリア：埼玉県・千葉県・東京都・神奈川県・大阪府");
    expect(mail.text).toContain("https://sakini.example/home");
    expect(mail.text).toContain("https://sakini.example/settings");
  });
});

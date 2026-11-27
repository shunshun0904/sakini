import { describe, expect, it } from "vitest";
import { campaignSince, campaignTableRows, parseCampaignPeriod, withRate } from "./admin-campaigns";

describe("運営の画面「広告・キャンペーン」（設計判断 129）", () => {
  it("期間は直近30日・直近90日・すべてから選び、形が違えば直近90日", () => {
    expect(parseCampaignPeriod("30")).toBe("30");
    expect(parseCampaignPeriod("all")).toBe("all");
    expect(parseCampaignPeriod(undefined)).toBe("90");
    expect(parseCampaignPeriod("7")).toBe("90");
    expect(parseCampaignPeriod(["all", "30"])).toBe("all");
  });

  it("期間のはじめを ISO の文字列で返す（すべてなら null）", () => {
    const now = new Date("2026-11-27T00:00:00.000Z");
    expect(campaignSince("30", now)).toBe("2026-10-28T00:00:00.000Z");
    expect(campaignSince("90", now)).toBe("2026-08-29T00:00:00.000Z");
    expect(campaignSince("all", now)).toBeNull();
  });

  it("利用開始と有料会員は、登録に対する割合も出す", () => {
    expect(withRate(3, 5)).toBe("3（60%）");
    expect(withRate(1, 3)).toBe("1（33%）");
    expect(withRate(0, 0)).toBe("0");
  });

  it("表の行にする（ないものは「—」、登録した場所は Web・アプリ）", () => {
    expect(
      campaignTableRows([
        {
          platform: "web",
          source: "google",
          medium: "cpc",
          campaign: "spring",
          registered: 4,
          activated: 2,
          paid: 1,
        },
        {
          platform: "app",
          source: "google-play",
          medium: "organic",
          campaign: null,
          registered: 2,
          activated: 0,
          paid: 0,
        },
      ]),
    ).toEqual([
      {
        key: "web|google|cpc|spring",
        source: "google",
        medium: "cpc",
        campaign: "spring",
        platform: "Web",
        registered: 4,
        activated: "2（50%）",
        paid: "1（25%）",
      },
      {
        key: "app|google-play|organic|",
        source: "google-play",
        medium: "organic",
        campaign: "—",
        platform: "アプリ",
        registered: 2,
        activated: "0（0%）",
        paid: "0（0%）",
      },
    ]);
  });
});

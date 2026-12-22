import { describe, expect, it } from "vitest";
import {
  LAST_TERMS_VERSION_WITHOUT_NOTICE,
  UPCOMING_TERMS_REVISION,
  adminSiteNoticeRequestSchema,
  formatTermsDate,
  termsRevisionNotice,
  termsRevisionProblems,
} from "../src";

const URL_TERMS = "https://example.com/terms";
const REVISION = {
  effectiveOn: "2027-02-01",
  changes: ["第4条に、例の禁止を足します", "第6条の、例の書き方を直します"],
};

describe("規約の改定の事前のお知らせ（設計判断 255）", () => {
  it("いまの版と予定は、事前に知らせる決まりに合っている（落ちたら docs/deployment.md の手順で知らせる）", () => {
    expect(termsRevisionProblems()).toEqual([]);
  });

  it("予定があるときは、お知らせの文が、見出し60文字・本文1000文字に収まる", () => {
    for (const revision of [REVISION, UPCOMING_TERMS_REVISION]) {
      if (!revision) continue;
      expect(
        adminSiteNoticeRequestSchema.safeParse(termsRevisionNotice(revision, URL_TERMS)).success,
      ).toBe(true);
    }
  });

  it("お知らせの文に、効力が生じる日・変わるところ・規約の場所を書く", () => {
    const { title, body } = termsRevisionNotice(REVISION, URL_TERMS);
    expect(title).toContain("改定のお知らせ");
    expect(body).toContain("2027年2月1日に");
    for (const change of REVISION.changes) expect(body).toContain(`・${change}`);
    expect(body).toContain(URL_TERMS);
    expect(formatTermsDate("2027-12-09")).toBe("2027年12月9日");
  });

  it("事前に知らせた記録がない版や、7日空いていない版は止める", () => {
    const check = (emailedOn?: string) =>
      termsRevisionProblems({
        version: "2027-02-01",
        upcoming: null,
        announced: emailedOn ? [{ effectiveOn: "2027-02-01", emailedOn }] : [],
      });
    expect(check()).toHaveLength(1);
    expect(check("2027-01-26")).toHaveLength(1);
    expect(check("2027-02-30")).toHaveLength(1);
    expect(check("2027-01-25")).toEqual([]);
    // 決まりの前の版は、記録がなくてよい
    expect(
      termsRevisionProblems({
        version: LAST_TERMS_VERSION_WITHOUT_NOTICE,
        upcoming: null,
        announced: [],
      }),
    ).toEqual([]);
  });

  it("予定は、いまの版より後の実在する日で、変わるところを書く", () => {
    const check = (effectiveOn: string, changes = REVISION.changes) =>
      termsRevisionProblems({
        version: LAST_TERMS_VERSION_WITHOUT_NOTICE,
        upcoming: { effectiveOn, changes },
        announced: [],
      });
    expect(check("2027-02-01")).toEqual([]);
    expect(check("2026-12-22")).toHaveLength(1);
    expect(check("2027-02-30")).toHaveLength(1);
    expect(check("2027-02-01", [])).toHaveLength(1);
  });
});

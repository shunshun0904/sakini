import { describe, expect, it } from "vitest";
import { siteNoticeMail } from "./site-notice-mail";

describe("障害などのお知らせのメール", () => {
  it("見出しを件名に、本文をそのまま入れ、通知の設定によらず送る理由を書く", () => {
    const mail = siteNoticeMail({
      title: "つながりにくくなっています",
      body: "ただいま原因を調べています。\n復旧したら、またお知らせします。",
      displayName: "ひより",
      siteUrl: "https://sakini.example",
    });
    expect(mail.subject).toBe("【Sakini】つながりにくくなっています");
    expect(mail.text).toMatch(/^ひよりさん\n/);
    expect(mail.text).toContain("ただいま原因を調べています。\n復旧したら、またお知らせします。");
    expect(mail.text).toContain("https://sakini.example");
    expect(mail.text).toContain("メールの通知の設定にかかわらずお送りしています");
  });

  it("ニックネームがなければ「こんにちは」で始める", () => {
    const mail = siteNoticeMail({
      title: "復旧しました",
      body: "ご不便をおかけしました。",
      displayName: "",
      siteUrl: "https://sakini.example",
    });
    expect(mail.text).toMatch(/^こんにちは\n/);
  });
});

import { describe, expect, it } from "vitest";
import { phaseAnnouncementMail } from "./phase-announcement";

const SITE = "https://sakini.example";

describe("段階を切り替えたときのお知らせ", () => {
  it("β版の公開：AIマッチングが始まり、すべて無料だと伝える", () => {
    const mail = phaseAnnouncementMail({
      kind: "beta_started",
      fromPrelaunch: true,
      displayName: "ひより",
      siteUrl: SITE,
    });
    expect(mail.subject).toBe("【Sakini】β版を公開しました（18歳未満の方はご利用いただけません）");
    expect(mail.text).toMatch(/^ひよりさん\n/);
    expect(mail.text).toContain("今夜から、あなたのAIがお相手のAIと話し始めます");
    expect(mail.text).toContain("すべての機能をどなたも無料");
    expect(mail.text).toContain(`${SITE}/home`);
    expect(mail.text).toContain(`${SITE}/settings`);
  });

  it("β版の公開：提供エリアの外の人には、その地域は人が集まりしだい始めると伝える（設計判断 144）", () => {
    const metro = ["11", "12", "13", "14"];
    const outside = phaseAnnouncementMail({
      kind: "beta_started",
      fromPrelaunch: true,
      displayName: "ひより",
      siteUrl: SITE,
      prefecture: "27",
      serviceArea: metro,
    });
    expect(outside.text).toContain(
      "いまは首都圏（東京・神奈川・埼玉・千葉）で、AIマッチングをしています。大阪府では、登録した人が集まりしだい始めます。始まったら、メールでお知らせします。",
    );
    expect(outside.text).not.toContain("今夜から");
    const inside = phaseAnnouncementMail({
      kind: "beta_started",
      fromPrelaunch: true,
      displayName: "ひより",
      siteUrl: SITE,
      prefecture: "13",
      serviceArea: metro,
    });
    expect(inside.text).toContain("今夜から、あなたのAIがお相手のAIと話し始めます");
  });

  it("正式公開：本マッチング後のメッセージの料金を伝える", () => {
    const mail = phaseAnnouncementMail({
      kind: "launched",
      fromPrelaunch: false,
      displayName: "",
      siteUrl: SITE,
    });
    expect(mail.subject).toBe("【Sakini】正式公開のお知らせ（18歳未満の方はご利用いただけません）");
    expect(mail.text).toMatch(/^こんにちは\n/);
    expect(mail.text).toContain(
      "有料会員（月額 2,980円・税込。3・6・12か月のプランは、1か月あたり 1,980円から）",
    );
    expect(mail.text).toContain(`${SITE}/pricing`);
    expect(mail.text).not.toContain("今夜から");
  });

  it("事前登録から直接の正式公開では、AIマッチングが始まることも伝える", () => {
    const mail = phaseAnnouncementMail({
      kind: "launched",
      fromPrelaunch: true,
      displayName: "とおる",
      siteUrl: SITE,
    });
    expect(mail.text).toContain("事前登録ありがとうございます");
    expect(mail.text).toContain("今夜から、あなたのAIがお相手のAIと話し始めます");
  });
});

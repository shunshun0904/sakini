import { describe, expect, it } from "vitest";
import {
  NIGHTLY_AI_SESSIONS,
  REFERRAL_AI_BONUS_DAYS,
  REFERRAL_AI_BONUS_MULTIPLIER,
  REFERRAL_BENEFITS,
  normalizeReferralCode,
  referralPath,
  referralPhaseNote,
  referralRewardKind,
  referralShareText,
} from "../src/referral";

describe("招待コード", () => {
  it("空白・ハイフンを除き、大文字にそろえる", () => {
    expect(normalizeReferralCode("abcd-2345")).toBe("ABCD2345");
    expect(normalizeReferralCode(" ABCD 2345 ")).toBe("ABCD2345");
  });

  it("8文字の英数字でなければ null", () => {
    expect(normalizeReferralCode("ABC")).toBeNull();
    expect(normalizeReferralCode("ABCD23456")).toBeNull();
    expect(normalizeReferralCode("ABCD234!")).toBeNull();
    expect(normalizeReferralCode("")).toBeNull();
    expect(normalizeReferralCode(null)).toBeNull();
  });

  it("招待リンクのパス", () => {
    expect(referralPath("ABCD2345")).toBe("/invite/ABCD2345");
  });
});

describe("紹介の特典", () => {
  it("女性はAIの会話が増える、それ以外は有料会員が1か月無料", () => {
    expect(referralRewardKind("female")).toBe("ai_bonus");
    expect(referralRewardKind("male")).toBe("free_month");
    expect(referralRewardKind("other")).toBe("free_month");
    expect(referralRewardKind(null)).toBe("free_month");
  });

  it("特典の説明に、料金と日数が入っている", () => {
    expect(REFERRAL_BENEFITS.free_month.body).toContain("月額 2,980円（税込）");
    expect(REFERRAL_BENEFITS.ai_bonus.title).toContain("60日間");
  });

  it("女性の特典は、60日間、毎晩の自動のAIマッチングが2倍（一晩に2人→4人。設計判断 164・197）", () => {
    expect([REFERRAL_AI_BONUS_DAYS, REFERRAL_AI_BONUS_MULTIPLIER, NIGHTLY_AI_SESSIONS]).toEqual([
      60, 2, 2,
    ]);
    expect(REFERRAL_BENEFITS.ai_bonus.title).toBe("60日間、毎晩のAIマッチングが2倍");
    expect(REFERRAL_BENEFITS.ai_bonus.body).toBe(
      "女性は、60日間、毎晩の自動のAIマッチングが2倍（一晩に2人→4人）になります。AIどうしが話すお相手が増えます。",
    );
  });

  it("送る文には、紹介した人にも特典があることを書く（ステルスマーケティングにならないように）", () => {
    const text = referralShareText("https://sakini.example/invite/ABCD2345");
    expect(text).toContain("https://sakini.example/invite/ABCD2345");
    expect(text).toContain("紹介した私にも特典があります");
  });

  it("送る文は宣伝に当たるので、18歳未満は利用できないことを書く（出会い系サイト規制法 第10条）", () => {
    expect(referralShareText("https://sakini.example/invite/ABCD2345")).toContain(
      "18歳未満の方はご利用いただけません",
    );
  });
});

describe("段階による特典の補足", () => {
  it("β版までは、1か月無料は正式公開の後に使うと伝える", () => {
    expect(referralPhaseNote("free_month", "prelaunch")).toMatch(/正式公開の後/);
    expect(referralPhaseNote("free_month", "beta")).toMatch(/正式公開の後/);
    expect(referralPhaseNote("free_month", "live")).toBeNull();
  });

  it("事前登録の間のAIの会話の特典は、β版の公開の日から数えると伝える", () => {
    expect(referralPhaseNote("ai_bonus", "prelaunch")).toMatch(/β版の公開の日から/);
    expect(referralPhaseNote("ai_bonus", "beta")).toBeNull();
    expect(referralPhaseNote("ai_bonus", "live")).toBeNull();
  });
});

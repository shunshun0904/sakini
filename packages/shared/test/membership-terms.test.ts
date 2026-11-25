import { describe, expect, it } from "vitest";
import {
  MEMBERSHIP_CONFIRM_TEXT,
  STRIPE_CHECKOUT_NOTE,
  membershipTermItems,
} from "../src/membership-terms";

const LABELS = ["内容", "料金", "支払方法", "支払時期", "使える時期", "解約", "取り消し・返金"];

const body = (items: ReturnType<typeof membershipTermItems>, label: string) =>
  items.find((item) => item.label === label)?.body ?? "";

describe("有料会員の最終確認画面に出す事項（特定商取引法 第12条の6。設計判断 110）", () => {
  it("内容・料金・支払いの方法と時期・使える時期・解約・取り消しと返金を、この順で出す", () => {
    expect(membershipTermItems("stripe").map((item) => item.label)).toEqual(LABELS);
    expect(membershipTermItems("google_play", { price: "￥2,980" }).map((i) => i.label)).toEqual(
      LABELS,
    );
  });

  it("Web（Stripe）：税込みの月額と、自動で更新すること、カードでの支払い、マイページからの解約", () => {
    const items = membershipTermItems("stripe");
    expect(body(items, "料金")).toBe("月額 2,980円（税込）。解約するまで、1か月ごとにかかります。");
    expect(body(items, "内容")).toContain("1か月ごとの自動更新");
    expect(body(items, "支払方法")).toContain("Stripe");
    expect(body(items, "支払時期")).toContain("お申し込みのときに初回分");
    expect(body(items, "使える時期")).toContain("すぐに");
    expect(body(items, "解約")).toContain("マイページの「お支払い・解約の管理」");
    expect(body(items, "解約")).toContain("次の更新日より前に解約すると、次のお支払いはありません");
    expect(body(items, "取り消し・返金")).toContain("返金はお受けしていません");
    expect(body(items, "取り消し・返金")).not.toContain("Google Play");
  });

  it("友だち紹介の無料の期間があるときは、初回の支払いが無料の期間の後になることを出す", () => {
    const items = membershipTermItems("stripe", { freeDays: 30 });
    expect(body(items, "料金")).toContain("最初の30日間は無料");
    expect(body(items, "支払時期")).toBe(
      "無料の期間（30日間）が終わる日に初回分を、以後は1か月ごとの更新日に自動でお支払いいただきます。",
    );
    expect(body(items, "解約")).toContain("（無料の期間を含む）");
    // 小数や負の数は、無料の期間なしとして扱う
    expect(body(membershipTermItems("stripe", { freeDays: -3 }), "料金")).not.toContain("無料");
  });

  it("アプリ（Google Play）：ストアの料金を出し、Google Play での支払いと解約と払い戻しを出す", () => {
    const items = membershipTermItems("google_play", { price: "￥2,980", freeDays: 30 });
    expect(body(items, "料金")).toBe("月額 ￥2,980（税込）。解約するまで、1か月ごとにかかります。");
    expect(body(items, "支払方法")).toContain("Google Play");
    expect(body(items, "支払時期")).toContain("Google Play から自動で");
    expect(body(items, "解約")).toContain("Google Play の「定期購入」");
    expect(body(items, "取り消し・返金")).toContain("48時間以内");
  });

  it("申し込みのボタンは、申し込みになることが分かる言葉にする（12条の6 第2項）", () => {
    expect(MEMBERSHIP_CONFIRM_TEXT.stripeButton).toContain("申し込む");
    expect(MEMBERSHIP_CONFIRM_TEXT.googlePlayButton).toContain("申し込む");
  });

  it("Stripe の支払いの画面に出す文は、1,200字までで、自動更新と解約を伝える", () => {
    expect(STRIPE_CHECKOUT_NOTE.length).toBeLessThanOrEqual(1200);
    expect(STRIPE_CHECKOUT_NOTE).toContain("自動で更新");
    expect(STRIPE_CHECKOUT_NOTE).toContain("2,980円（税込）");
    expect(STRIPE_CHECKOUT_NOTE).toContain("解約");
  });
});

import { describe, expect, it } from "vitest";
import {
  MEMBERSHIP_CONFIRM_TEXT,
  MEMBERSHIP_REFUND_FORMULA,
  STRIPE_CHECKOUT_NOTE,
  membershipSalesTerms,
  membershipTermItems,
  stripeCheckoutNote,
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

describe("3・6・12か月のプランの最終確認画面（設計判断 131）", () => {
  it("選んだプランの期間・総額・1か月あたりの額・更新の間隔を出す", () => {
    const items = membershipTermItems("stripe", { months: 12 });
    expect(items.map((item) => item.label)).toEqual(LABELS);
    expect(body(items, "内容")).toContain("12か月ごとの自動更新");
    expect(body(items, "料金")).toBe(
      "12か月 23,760円（税込・1か月あたり 1,980円）。12か月分をまとめてお支払いいただき、解約するまで、12か月ごとに同じ額がかかります。",
    );
    expect(body(items, "支払時期")).toBe(
      "お申し込みのときに初回分を、以後は12か月ごとの更新日に自動でお支払いいただきます。",
    );
    expect(body(items, "解約")).toContain("次の更新日より前に解約すると、次のお支払いはありません");
    // 更新の前のお知らせ（設計判断 133）。月額のプランには出さない
    expect(body(items, "解約")).toContain("更新日の7日前に、メールでお知らせします。");
    expect(body(membershipTermItems("stripe"), "解約")).not.toContain("お知らせします");
  });

  it("途中で退会したときの返金の式（払った額 − 2,980円 × 使った月数 − 事務手数料 1,000円）を出す", () => {
    expect(MEMBERSHIP_REFUND_FORMULA).toBe(
      "お支払いの額 − 2,980円 × ご利用の月数（1か月に満たない日は1か月と数えます）− 事務手数料 1,000円",
    );
    for (const months of [3, 6, 12] as const) {
      const refund = body(membershipTermItems("stripe", { months }), "取り消し・返金");
      expect(refund).toContain("お申し込みの後の取り消しはお受けしていません。");
      expect(refund).toContain(
        `期間の途中で退会したときは、ご請求により、次の額を返金します：${MEMBERSHIP_REFUND_FORMULA}。`,
      );
      expect(refund).toContain("0円以下になるときは返金しません。");
    }
    // 月額のプランは、いままでどおり返金しない
    expect(body(membershipTermItems("stripe", { months: 1 }), "取り消し・返金")).not.toContain(
      "返金します",
    );
  });

  it("アプリ（Google Play）：ストアの料金と、Google Play の払い戻しの決まりも出す", () => {
    const items = membershipTermItems("google_play", { months: 6, price: "￥14,280" });
    expect(body(items, "料金")).toContain("6か月 ￥14,280（税込・1か月あたり 2,380円）");
    expect(body(items, "支払時期")).toContain("6か月ごとの更新日に、Google Play から自動で");
    expect(body(items, "取り消し・返金")).toContain("返金します");
    expect(body(items, "取り消し・返金")).toContain("48時間以内");
  });

  it("友だち紹介の無料の期間は、長いプランでも最初に付く", () => {
    const items = membershipTermItems("stripe", { months: 3, freeDays: 30 });
    expect(body(items, "料金")).toContain("最初の30日間は無料");
    expect(body(items, "支払時期")).toBe(
      "無料の期間（30日間）が終わる日に初回分を、以後は3か月ごとの更新日に自動でお支払いいただきます。",
    );
  });

  it("Stripe の支払いの画面の文は、プランの期間と額を伝える（月額はいままでと同じ文）", () => {
    expect(stripeCheckoutNote(1)).toBe(STRIPE_CHECKOUT_NOTE);
    for (const months of [3, 6, 12] as const) {
      const note = stripeCheckoutNote(months);
      expect(note.length).toBeLessThanOrEqual(1200);
      expect(note).toContain(`${months}か月ごとに自動で更新`);
      expect(note).toContain("返金");
    }
    expect(stripeCheckoutNote(12)).toContain("12か月ごとに 23,760円（税込）");
  });

  it("特定商取引法に基づく表記：すべてのプランの料金と、共通の支払時期・解約・返金", () => {
    const terms = membershipSalesTerms();
    expect(terms.prices).toEqual([
      "月額 2,980円（税込）",
      "3か月 8,040円（税込・1か月あたり 2,680円）",
      "6か月 14,280円（税込・1か月あたり 2,380円）",
      "12か月 23,760円（税込・1か月あたり 1,980円）",
    ]);
    expect(terms.paymentTiming).toContain("期間の分をまとめて");
    expect(terms.cancellation).toContain("いつでも解約できます");
    expect(terms.cancellation).toContain(
      "3・6・12か月のプランは、更新日の7日前にメールでお知らせします。",
    );
    expect(terms.refund).toContain("月額のプランは、お支払い後の返金をお受けしていません");
    expect(terms.refund).toContain(MEMBERSHIP_REFUND_FORMULA);
  });
});

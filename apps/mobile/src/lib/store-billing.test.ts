import { ApiError } from "@sakini/api-client";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as iap from "expo-iap";
import {
  buyMembership,
  defaultStoreDeps,
  ownedSubscriptionProduct,
  prepareMembership,
  restoreMembership,
  useMembershipPurchase,
  type StoreDeps,
  type StorePurchase,
} from "./store-billing";

const listeners: {
  updated?: (purchase: Record<string, unknown>) => void;
  failed?: (error: unknown) => void;
} = {};

jest.mock("expo-application", () => ({ applicationId: "jp.example.sakini" }));
jest.mock("expo-iap", () => ({
  initConnection: jest.fn(async () => true),
  fetchProducts: jest.fn(),
  requestPurchase: jest.fn(async () => null),
  getAvailablePurchases: jest.fn(async () => []),
  deepLinkToSubscriptions: jest.fn(async () => undefined),
  isUserCancelledError: (error: unknown) => (error as { code?: string }).code === "user-cancelled",
  purchaseUpdatedListener: jest.fn((listener: (purchase: Record<string, unknown>) => void) => {
    listeners.updated = listener;
    return { remove: jest.fn() };
  }),
  purchaseErrorListener: jest.fn((listener: (error: unknown) => void) => {
    listeners.failed = listener;
    return { remove: jest.fn() };
  }),
}));

const ACCOUNT = {
  productId: "sakini_membership",
  accountId: "0b6f4f0c-6b8f-4d5c-9b55-3c1f0f2b9a11",
};

const MONTHLY = { months: 1 as const, price: "￥2,980", offerToken: "offer-token" };
const YEARLY = { months: 12 as const, price: "￥23,760", offerToken: "yearly-token" };

function deps(overrides: Partial<StoreDeps> = {}): StoreDeps {
  return {
    platform: "android",
    connect: async () => true,
    loadOffers: async () => [MONTHLY, YEARLY],
    purchase: async ({ productId }) => ({ productId, purchaseToken: "tok-1", pending: false }),
    ownedPurchases: async () => [],
    openManagement: async () => undefined,
    ...overrides,
  };
}

function api(subscribed = true) {
  return {
    googlePlayAccount: jest.fn(async () => ACCOUNT),
    verifyGooglePlayPurchase: jest.fn(async () => ({ status: "active", subscribed })),
  };
}

describe("アプリの有料会員の申し込み（Google Play。設計判断 106）", () => {
  it("サーバーの商品と購入に付ける ID に、Google Play のプランの料金を合わせて申し込みを出す", async () => {
    await expect(prepareMembership(api(), deps())).resolves.toEqual({
      ...ACCOUNT,
      offers: [MONTHLY, YEARLY],
    });
  });

  it("Android でない・サーバーが断った・Google Play につながらない・商品がないときは出さない", async () => {
    await expect(prepareMembership(api(), deps({ platform: "ios" }))).resolves.toBeNull();
    const refused = api();
    refused.googlePlayAccount.mockRejectedValue(
      new ApiError("conflict", "すでに有料会員です。", 409),
    );
    await expect(prepareMembership(refused, deps())).resolves.toBeNull();
    await expect(
      prepareMembership(api(), deps({ connect: async () => false })),
    ).resolves.toBeNull();
    await expect(
      prepareMembership(api(), deps({ loadOffers: async () => [] })),
    ).resolves.toBeNull();
  });

  it("購入したらサーバーで確かめる（アプリでは承認しない）", async () => {
    const server = api();
    const purchase = jest.fn(async () => ({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-1",
      pending: false,
    }));
    // 選んだプラン（12か月）の案内で頼む
    await expect(buyMembership(server, deps({ purchase }), ACCOUNT, YEARLY)).resolves.toEqual({
      kind: "subscribed",
    });

    expect(purchase).toHaveBeenCalledWith({
      productId: ACCOUNT.productId,
      offerToken: "yearly-token",
      accountId: ACCOUNT.accountId,
    });
    expect(server.verifyGooglePlayPurchase).toHaveBeenCalledWith({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-1",
    });
  });

  it("やめた・支払いの手続き中・サーバーが断ったときを分けて返す", async () => {
    await expect(
      buyMembership(api(), deps({ purchase: async () => null }), ACCOUNT, MONTHLY),
    ).resolves.toEqual({ kind: "cancelled" });
    const pending = deps({
      purchase: async () => ({ productId: ACCOUNT.productId, purchaseToken: "t", pending: true }),
    });
    await expect(buyMembership(api(false), pending, ACCOUNT, MONTHLY)).resolves.toEqual({
      kind: "pending",
    });
    const refused = api();
    refused.verifyGooglePlayPurchase.mockRejectedValue(
      new ApiError("conflict", "すでに Web で有料会員です。", 409),
    );
    await expect(buyMembership(refused, deps(), ACCOUNT, MONTHLY)).resolves.toEqual({
      kind: "failed",
      message: "すでに Web で有料会員です。",
    });
  });

  it("鍵の画面では、はじめに月額を選び、選び直したプランで購入する（設計判断 131）", async () => {
    const server = api();
    const purchase = jest.fn(async () => ({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-12",
      pending: false,
    }));
    const onSubscribed = jest.fn();
    const store = deps({ purchase });
    // RNTL 14 の renderHook は非同期
    const { result } = await renderHook(() =>
      useMembershipPurchase(server, true, onSubscribed, store),
    );
    await waitFor(() => expect(result.current.offers).toEqual([MONTHLY, YEARLY]));
    expect(result.current.selected).toEqual(MONTHLY);

    await act(async () => result.current.select(12));
    expect(result.current.selected).toEqual(YEARLY);
    await act(async () => result.current.buy());
    expect(purchase).toHaveBeenCalledWith({
      productId: ACCOUNT.productId,
      offerToken: "yearly-token",
      accountId: ACCOUNT.accountId,
    });
    expect(onSubscribed).toHaveBeenCalledTimes(1);
  });

  it("確かめられていない購入を確かめ直す（ほかの商品は見ない。失敗しても例外にしない）", async () => {
    const server = api();
    const owned: StorePurchase[] = [
      { productId: "other", purchaseToken: "x", pending: false },
      { productId: ACCOUNT.productId, purchaseToken: "tok-9", pending: false },
    ];
    await expect(
      restoreMembership(server, deps({ ownedPurchases: async () => owned }), ACCOUNT.productId),
    ).resolves.toBe(true);
    expect(server.verifyGooglePlayPurchase).toHaveBeenCalledTimes(1);
    const failing = deps({
      ownedPurchases: async () => {
        throw new Error("billing unavailable");
      },
    });
    await expect(restoreMembership(server, failing, ACCOUNT.productId)).resolves.toBe(false);
  });

  it("設定の管理の入口は、この端末で定期購入を持っているときだけ", async () => {
    const owned = deps({
      ownedPurchases: async () => [
        { productId: ACCOUNT.productId, purchaseToken: "t", pending: false },
      ],
    });
    await expect(ownedSubscriptionProduct(owned)).resolves.toBe(ACCOUNT.productId);
    await expect(ownedSubscriptionProduct(deps())).resolves.toBeNull();
    await expect(ownedSubscriptionProduct(deps({ platform: "web" }))).resolves.toBeNull();
  });
});

describe("expo-iap で Google Play を使う", () => {
  // 使うところだけを書いた Google Play の料金の段（expo-iap の型の一部）
  const phase = (yen: number, period: string, currency = "JPY") => ({
    formattedPrice: `￥${yen.toLocaleString("en-US")}`,
    billingPeriod: period,
    priceAmountMicros: String(yen * 1_000_000),
    priceCurrencyCode: currency,
  });
  const mockProducts = (subscriptionOffers: unknown[]) => {
    const products = [
      {
        id: ACCOUNT.productId,
        platform: "android",
        type: "subs",
        displayPrice: "￥2,980",
        subscriptionOffers,
      },
    ];
    jest
      .mocked(iap.fetchProducts)
      .mockResolvedValue(products as unknown as Awaited<ReturnType<typeof iap.fetchProducts>>);
  };

  it("基本プランごとに、基本の案内（料金が1段だけ）を選び、その料金を出す（設計判断 131）", async () => {
    mockProducts([
      {
        basePlanIdAndroid: "12-months",
        displayPrice: "￥23,760",
        offerTokenAndroid: "yearly-offer",
        pricingPhasesAndroid: { pricingPhaseList: [phase(23760, "P1Y")] },
      },
      {
        basePlanIdAndroid: "1-month",
        displayPrice: "￥0",
        offerTokenAndroid: "trial-offer",
        pricingPhasesAndroid: {
          pricingPhaseList: [{ ...phase(0, "P1M"), formattedPrice: "無料" }, phase(2980, "P1M")],
        },
      },
      {
        basePlanIdAndroid: "1-month",
        displayPrice: "￥2,980",
        offerTokenAndroid: "base-offer",
        pricingPhasesAndroid: { pricingPhaseList: [phase(2980, "P1M")] },
      },
      {
        basePlanIdAndroid: "3-months",
        displayPrice: "￥8,040",
        offerTokenAndroid: "quarterly-offer",
        pricingPhasesAndroid: { pricingPhaseList: [phase(8040, "P3M")] },
      },
    ]);

    // 期間の短い順に並べる
    await expect(defaultStoreDeps().loadOffers(ACCOUNT.productId)).resolves.toEqual([
      { months: 1, price: "￥2,980", offerToken: "base-offer" },
      { months: 3, price: "￥8,040", offerToken: "quarterly-offer" },
      { months: 12, price: "￥23,760", offerToken: "yearly-offer" },
    ]);
    expect(iap.fetchProducts).toHaveBeenCalledWith({ skus: [ACCOUNT.productId], type: "subs" });
  });

  it("料金・期間・通貨が料金の一覧と違う基本プランと、知らない基本プランは出さない", async () => {
    mockProducts([
      // 税を足し忘れたなど、額が違う
      {
        basePlanIdAndroid: "1-month",
        displayPrice: "￥2,709",
        offerTokenAndroid: "wrong-amount",
        pricingPhasesAndroid: { pricingPhaseList: [phase(2709, "P1M")] },
      },
      // 期間が違う（6か月の ID に、3か月ごとの請求）
      {
        basePlanIdAndroid: "6-months",
        displayPrice: "￥14,280",
        offerTokenAndroid: "wrong-period",
        pricingPhasesAndroid: { pricingPhaseList: [phase(14280, "P3M")] },
      },
      // 日本円でない
      {
        basePlanIdAndroid: "3-months",
        displayPrice: "$54",
        offerTokenAndroid: "wrong-currency",
        pricingPhasesAndroid: { pricingPhaseList: [phase(8040, "P3M", "USD")] },
      },
      // 知らない ID と、ID のない案内
      {
        basePlanIdAndroid: "yearly",
        displayPrice: "￥23,760",
        offerTokenAndroid: "unknown-plan",
        pricingPhasesAndroid: { pricingPhaseList: [phase(23760, "P1Y")] },
      },
      {
        displayPrice: "￥2,980",
        offerTokenAndroid: "no-plan-id",
        pricingPhasesAndroid: { pricingPhaseList: [phase(2980, "P1M")] },
      },
      // 12か月は、毎年の請求なら出す
      {
        basePlanIdAndroid: "12-months",
        displayPrice: "￥23,760",
        offerTokenAndroid: "yearly-offer",
        pricingPhasesAndroid: { pricingPhaseList: [phase(23760, "P1Y")] },
      },
    ]);
    await expect(defaultStoreDeps().loadOffers(ACCOUNT.productId)).resolves.toEqual([
      { months: 12, price: "￥23,760", offerToken: "yearly-offer" },
    ]);

    mockProducts([]);
    await expect(defaultStoreDeps().loadOffers(ACCOUNT.productId)).resolves.toEqual([]);
  });

  it("購入に付ける ID と案内を渡して頼み、Google Play の知らせで結果を返す", async () => {
    const store = defaultStoreDeps();
    const waiting = store.purchase({
      productId: ACCOUNT.productId,
      offerToken: "base-offer",
      accountId: ACCOUNT.accountId,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(iap.requestPurchase).toHaveBeenCalledWith({
      type: "subs",
      request: {
        google: {
          skus: [ACCOUNT.productId],
          subscriptionOffers: [{ sku: ACCOUNT.productId, offerToken: "base-offer" }],
          obfuscatedAccountId: ACCOUNT.accountId,
        },
      },
    });
    listeners.updated?.({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-1",
      purchaseState: "purchased",
    });
    await expect(waiting).resolves.toEqual({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-1",
      pending: false,
    });

    const cancelled = store.purchase({
      productId: ACCOUNT.productId,
      offerToken: "base-offer",
      accountId: ACCOUNT.accountId,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    listeners.failed?.({ code: "user-cancelled" });
    await expect(cancelled).resolves.toBeNull();
  });

  it("管理の画面は、このアプリのパッケージ名と商品を指定して開く", async () => {
    await defaultStoreDeps().openManagement(ACCOUNT.productId);
    expect(iap.deepLinkToSubscriptions).toHaveBeenCalledWith({
      skuAndroid: ACCOUNT.productId,
      packageNameAndroid: "jp.example.sakini",
    });
  });
});

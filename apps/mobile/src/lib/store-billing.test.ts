import { ApiError } from "@sakini/api-client";
import * as iap from "expo-iap";
import {
  buyMembership,
  defaultStoreDeps,
  ownedSubscriptionProduct,
  prepareMembership,
  restoreMembership,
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

function deps(overrides: Partial<StoreDeps> = {}): StoreDeps {
  return {
    platform: "android",
    connect: async () => true,
    loadOffer: async () => ({ price: "￥2,980", offerToken: "offer-token" }),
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
  it("サーバーの商品と購入に付ける ID に、Google Play の料金を合わせて申し込みを出す", async () => {
    await expect(prepareMembership(api(), deps())).resolves.toEqual({
      ...ACCOUNT,
      price: "￥2,980",
      offerToken: "offer-token",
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
      prepareMembership(api(), deps({ loadOffer: async () => null })),
    ).resolves.toBeNull();
  });

  it("購入したらサーバーで確かめる（アプリでは承認しない）", async () => {
    const server = api();
    const purchase = jest.fn(async () => ({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-1",
      pending: false,
    }));
    const offer = { ...ACCOUNT, price: "￥2,980", offerToken: "offer-token" };

    await expect(buyMembership(server, deps({ purchase }), offer)).resolves.toEqual({
      kind: "subscribed",
    });

    expect(purchase).toHaveBeenCalledWith({
      productId: ACCOUNT.productId,
      offerToken: "offer-token",
      accountId: ACCOUNT.accountId,
    });
    expect(server.verifyGooglePlayPurchase).toHaveBeenCalledWith({
      productId: ACCOUNT.productId,
      purchaseToken: "tok-1",
    });
  });

  it("やめた・支払いの手続き中・サーバーが断ったときを分けて返す", async () => {
    const offer = { ...ACCOUNT, price: "￥2,980", offerToken: "offer-token" };
    await expect(
      buyMembership(api(), deps({ purchase: async () => null }), offer),
    ).resolves.toEqual({ kind: "cancelled" });
    const pending = deps({
      purchase: async () => ({ productId: ACCOUNT.productId, purchaseToken: "t", pending: true }),
    });
    await expect(buyMembership(api(false), pending, offer)).resolves.toEqual({ kind: "pending" });
    const refused = api();
    refused.verifyGooglePlayPurchase.mockRejectedValue(
      new ApiError("conflict", "すでに Web で有料会員です。", 409),
    );
    await expect(buyMembership(refused, deps(), offer)).resolves.toEqual({
      kind: "failed",
      message: "すでに Web で有料会員です。",
    });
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
  it("月額の基本プラン（1-month）の、基本の案内（料金が1段だけ）を選び、その料金を出す", async () => {
    // 使うところだけを書いた Google Play の商品（expo-iap の型の一部）
    const products = [
      {
        id: ACCOUNT.productId,
        platform: "android",
        type: "subs",
        displayPrice: "￥0",
        subscriptionOffers: [
          {
            basePlanIdAndroid: "12-months",
            displayPrice: "￥23,760",
            offerTokenAndroid: "yearly-offer",
            pricingPhasesAndroid: { pricingPhaseList: [{ formattedPrice: "￥23,760" }] },
          },
          {
            basePlanIdAndroid: "1-month",
            displayPrice: "￥0",
            offerTokenAndroid: "trial-offer",
            pricingPhasesAndroid: {
              pricingPhaseList: [{ formattedPrice: "無料" }, { formattedPrice: "￥2,980" }],
            },
          },
          {
            basePlanIdAndroid: "1-month",
            displayPrice: "￥2,980",
            offerTokenAndroid: "base-offer",
            pricingPhasesAndroid: { pricingPhaseList: [{ formattedPrice: "￥2,980" }] },
          },
        ],
      },
    ];
    jest
      .mocked(iap.fetchProducts)
      .mockResolvedValue(products as unknown as Awaited<ReturnType<typeof iap.fetchProducts>>);

    await expect(defaultStoreDeps().loadOffer(ACCOUNT.productId)).resolves.toEqual({
      price: "￥2,980",
      offerToken: "base-offer",
    });
    expect(iap.fetchProducts).toHaveBeenCalledWith({ skus: [ACCOUNT.productId], type: "subs" });
  });

  it("月額の基本プランがなければ出さない（3・6・12か月の料金を月額として出さない。設計判断 131）", async () => {
    const products = [
      {
        id: ACCOUNT.productId,
        platform: "android",
        type: "subs",
        displayPrice: "￥8,040",
        subscriptionOffers: [
          {
            basePlanIdAndroid: "3-months",
            displayPrice: "￥8,040",
            offerTokenAndroid: "quarterly-offer",
            pricingPhasesAndroid: { pricingPhaseList: [{ formattedPrice: "￥8,040" }] },
          },
          {
            displayPrice: "￥2,980",
            offerTokenAndroid: "unknown-plan-offer",
            pricingPhasesAndroid: { pricingPhaseList: [{ formattedPrice: "￥2,980" }] },
          },
        ],
      },
    ];
    jest
      .mocked(iap.fetchProducts)
      .mockResolvedValue(products as unknown as Awaited<ReturnType<typeof iap.fetchProducts>>);
    await expect(defaultStoreDeps().loadOffer(ACCOUNT.productId)).resolves.toBeNull();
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

import { GOOGLE_PLAY_BASE_PLAN_IDS } from "@sakini/shared";
import * as Application from "expo-application";
import * as iap from "expo-iap";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import type { AppApi } from "./api";

/**
 * アプリの有料会員の申し込み（Google Play の定期購入。設計判断 106）。
 * 購入はアプリが Google Play に頼み、購入トークンをサーバーに送る。サーバーが Google Play で確かめて、
 * 有料会員にし、購入を承認する（アプリでは承認しない。Web で有料会員の人の購入などをサーバーが断れるように）。
 * 購入には、サーバーが作った利用者ごとのランダムな ID を付ける（本人を表す値は Google に渡さない）。
 * ネイティブのモジュールがない環境（Expo Go・開発用の Web）や Android 以外では、申し込みを出さない
 */

type MembershipApi = Pick<AppApi, "googlePlayAccount" | "verifyGooglePlayPurchase">;

export type StoreOffer = {
  /** 月の料金（Google Play が出す表示。例：￥2,980） */
  price: string;
  offerToken: string;
};

export type StorePurchase = {
  productId: string;
  purchaseToken: string;
  /** 支払いの手続き中（コンビニ払いなど）。済んだらサーバーが承認する */
  pending: boolean;
};

export type StoreDeps = {
  platform: string;
  /** Google Play につなぐ。使えない環境では false */
  connect: () => Promise<boolean>;
  loadOffer: (productId: string) => Promise<StoreOffer | null>;
  /** 購入を頼み、結果を待つ。やめたときは null */
  purchase: (input: {
    productId: string;
    offerToken: string;
    accountId: string;
  }) => Promise<StorePurchase | null>;
  /** この端末の Google アカウントで持っている購入（確かめていないものも含む） */
  ownedPurchases: () => Promise<StorePurchase[]>;
  /** Google Play の定期購入の管理の画面を開く */
  openManagement: (productId: string) => Promise<void>;
};

export type MembershipOffer = StoreOffer & { productId: string; accountId: string };

export type PurchaseOutcome =
  | { kind: "subscribed" }
  | { kind: "pending" }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

const FAILED = "申し込みを完了できませんでした。時間をおいて、もう一度お試しください。";

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : FAILED;
}

/**
 * 月額の基本プラン（ID は 1-month。設計判断 131）の、基本の案内（料金が1段だけ）を選ぶ。なければその基本プランの最初の案内。
 * 3・6・12か月の基本プランは、プランを選ぶ画面ができるまで出さない（月額として出さないように、ID で見分ける）
 */
function chooseOffer(
  offers: readonly {
    basePlanIdAndroid?: string | null;
    offerTokenAndroid?: string | null;
    displayPrice: string;
    pricingPhasesAndroid?: { pricingPhaseList: { formattedPrice: string }[] } | null;
  }[],
): StoreOffer | null {
  const usable = offers.filter(
    (offer) => offer.offerTokenAndroid && offer.basePlanIdAndroid === GOOGLE_PLAY_BASE_PLAN_IDS[1],
  );
  const base =
    usable.find((offer) => offer.pricingPhasesAndroid?.pricingPhaseList.length === 1) ?? usable[0];
  if (!base?.offerTokenAndroid) return null;
  const phases = base.pricingPhasesAndroid?.pricingPhaseList ?? [];
  return {
    price: phases[phases.length - 1]?.formattedPrice ?? base.displayPrice,
    offerToken: base.offerTokenAndroid,
  };
}

/**
 * expo-iap で Google Play を使う。expo-iap は読み込むだけではネイティブのモジュールを使わないので、
 * ネイティブのモジュールがない環境（Expo Go）でも読み込める（つなぐところで false になる）
 */
export function defaultStoreDeps(): StoreDeps {
  return {
    platform: Platform.OS,
    connect: async () => {
      try {
        return Boolean(await iap.initConnection());
      } catch {
        return false;
      }
    },
    loadOffer: async (productId) => {
      const products = await iap.fetchProducts({ skus: [productId], type: "subs" });
      const product = (products ?? []).find(
        (item) => item.id === productId && item.platform === "android" && item.type === "subs",
      );
      return product && "subscriptionOffers" in product
        ? chooseOffer(product.subscriptionOffers ?? [])
        : null;
    },
    purchase: async ({ productId, offerToken, accountId }) => {
      return new Promise<StorePurchase | null>((resolve, reject) => {
        const done = (finish: () => void) => {
          updated.remove();
          failed.remove();
          finish();
        };
        const updated = iap.purchaseUpdatedListener((purchase) => {
          if (purchase.productId !== productId || !purchase.purchaseToken) return;
          const token = purchase.purchaseToken;
          done(() =>
            resolve({
              productId,
              purchaseToken: token,
              pending: purchase.purchaseState === "pending",
            }),
          );
        });
        const failed = iap.purchaseErrorListener((error) => {
          done(() => (iap.isUserCancelledError(error) ? resolve(null) : reject(error)));
        });
        iap
          .requestPurchase({
            type: "subs",
            request: {
              google: {
                skus: [productId],
                subscriptionOffers: [{ sku: productId, offerToken }],
                obfuscatedAccountId: accountId,
              },
            },
          })
          .catch((error: unknown) => done(() => reject(error)));
      });
    },
    ownedPurchases: async () => {
      return (await iap.getAvailablePurchases()).flatMap((purchase) =>
        purchase.purchaseToken
          ? [
              {
                productId: purchase.productId,
                purchaseToken: purchase.purchaseToken,
                pending: purchase.purchaseState === "pending",
              },
            ]
          : [],
      );
    },
    openManagement: async (productId) => {
      await iap.deepLinkToSubscriptions({
        skuAndroid: productId,
        packageNameAndroid: Application.applicationId,
      });
    },
  };
}

/**
 * 申し込みの準備：サーバーから商品と購入に付ける ID をもらい、Google Play から料金を読む。
 * 申し込めない（Android でない・準備中・女性・すでに有料会員・Google Play につながらない）ときは null
 */
export async function prepareMembership(
  api: MembershipApi,
  deps: StoreDeps,
): Promise<MembershipOffer | null> {
  if (deps.platform !== "android") return null;
  try {
    const account = await api.googlePlayAccount();
    if (!(await deps.connect())) return null;
    const offer = await deps.loadOffer(account.productId);
    return offer ? { ...offer, ...account } : null;
  } catch {
    return null;
  }
}

/** Google Play で購入して、サーバーで確かめる */
export async function buyMembership(
  api: MembershipApi,
  deps: StoreDeps,
  offer: MembershipOffer,
): Promise<PurchaseOutcome> {
  try {
    const purchase = await deps.purchase({
      productId: offer.productId,
      offerToken: offer.offerToken,
      accountId: offer.accountId,
    });
    if (!purchase) return { kind: "cancelled" };
    const result = await api.verifyGooglePlayPurchase({
      productId: purchase.productId,
      purchaseToken: purchase.purchaseToken,
    });
    if (result.subscribed) return { kind: "subscribed" };
    return purchase.pending ? { kind: "pending" } : { kind: "failed", message: FAILED };
  } catch (error) {
    return { kind: "failed", message: messageOf(error) };
  }
}

/**
 * 購入したのにサーバーで確かめられていないもの（通信が切れたなど）を、確かめ直す。
 * 有料会員になったら true。失敗しても例外にしない
 */
export async function restoreMembership(
  api: MembershipApi,
  deps: StoreDeps,
  productId: string,
): Promise<boolean> {
  try {
    for (const purchase of await deps.ownedPurchases()) {
      if (purchase.productId !== productId) continue;
      const result = await api.verifyGooglePlayPurchase({
        productId,
        purchaseToken: purchase.purchaseToken,
      });
      if (result.subscribed) return true;
    }
  } catch {
    // 次に開いたときに、もう一度確かめる
  }
  return false;
}

export type MembershipPurchase = {
  /** 申し込みを出すか（null のあいだは読み込み中か、申し込めない） */
  offer: MembershipOffer | null;
  busy: boolean;
  message: string | null;
  buy: () => Promise<void>;
};

/**
 * 鍵の画面の申し込み。開いたときに準備し、確かめられていない購入があれば確かめ直す。
 * 有料会員になったら onSubscribed を呼ぶ（画面を読み直す）
 */
export function useMembershipPurchase(
  api: MembershipApi,
  enabled: boolean,
  onSubscribed: () => void,
  deps: StoreDeps = defaultStoreDeps(),
): MembershipPurchase {
  const [offer, setOffer] = useState<MembershipOffer | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const depsRef = useRef(deps);
  const subscribedRef = useRef(onSubscribed);
  useEffect(() => {
    subscribedRef.current = onSubscribed;
  }, [onSubscribed]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void (async () => {
      const prepared = await prepareMembership(api, depsRef.current);
      if (!active || !prepared) return;
      if (await restoreMembership(api, depsRef.current, prepared.productId)) {
        if (active) subscribedRef.current();
        return;
      }
      if (active) setOffer(prepared);
    })();
    return () => {
      active = false;
    };
  }, [api, enabled]);

  const buy = useCallback(async () => {
    if (!offer || busy) return;
    setBusy(true);
    setMessage(null);
    const outcome = await buyMembership(api, depsRef.current, offer);
    setBusy(false);
    if (outcome.kind === "subscribed") subscribedRef.current();
    else if (outcome.kind === "pending") {
      setMessage(
        "お支払いの手続きが済むと、有料会員になります（Google Play からお知らせが届きます）。",
      );
    } else if (outcome.kind === "failed") setMessage(outcome.message);
  }, [api, busy, offer]);

  return { offer, busy, message, buy };
}

/**
 * この端末の Google アカウントで持っている定期購入の商品の ID（設定の「Google Play の定期購入を管理」に使う）。
 * 持っていない・使えない環境では null
 */
export async function ownedSubscriptionProduct(deps: StoreDeps): Promise<string | null> {
  if (deps.platform !== "android") return null;
  try {
    if (!(await deps.connect())) return null;
    return (await deps.ownedPurchases())[0]?.productId ?? null;
  } catch {
    return null;
  }
}

/** 設定から、Google Play の定期購入の管理の画面を開く（持っている購入があるときだけ出す） */
export function useSubscriptionManagement(
  deps: StoreDeps = defaultStoreDeps(),
): (() => Promise<void>) | null {
  const [productId, setProductId] = useState<string | null>(null);
  const depsRef = useRef(deps);
  useEffect(() => {
    let active = true;
    void ownedSubscriptionProduct(depsRef.current).then((id) => {
      if (active) setProductId(id);
    });
    return () => {
      active = false;
    };
  }, []);
  if (!productId) return null;
  return async () => {
    try {
      await depsRef.current.openManagement(productId);
    } catch {
      // Google Play が開けない端末では何もしない
    }
  };
}

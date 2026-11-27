import {
  GOOGLE_PLAY_BASE_PLAN_IDS,
  MEMBERSHIP_PLAN_MONTHS,
  membershipPlan,
  type MembershipPlanMonths,
} from "@sakini/shared";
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
 * ネイティブのモジュールがない環境（Expo Go・開発用の Web）や Android 以外では、申し込みを出さない。
 * プランは月額と3・6・12か月（1つの定期購入の基本プラン。設計判断 131）。ストアの料金・期間・通貨が
 * 料金の一覧（@sakini/shared の MEMBERSHIP_PLANS）と同じ基本プランだけを出す（最終確認の画面の表示と請求をそろえる）
 */

type MembershipApi = Pick<AppApi, "googlePlayAccount" | "verifyGooglePlayPurchase">;

export type StoreOffer = {
  /** プランの期間（か月） */
  months: MembershipPlanMonths;
  /** Google Play が出す料金（例：￥2,980。日本の Google Play の料金は税込み） */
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
  /** 出せるプランの案内（期間の短い順） */
  loadOffers: (productId: string) => Promise<StoreOffer[]>;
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

/** 申し込みに使う商品と、購入に付ける ID と、出せるプラン */
export type MembershipOffers = { productId: string; accountId: string; offers: StoreOffer[] };

export type PurchaseOutcome =
  | { kind: "subscribed" }
  | { kind: "pending" }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

const FAILED = "申し込みを完了できませんでした。時間をおいて、もう一度お試しください。";

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : FAILED;
}

/** Google Play の料金の段（expo-iap の PricingPhaseAndroid の一部） */
type PricingPhase = {
  formattedPrice: string;
  billingPeriod?: string;
  priceAmountMicros?: string;
  priceCurrencyCode?: string;
};

/** Google Play の案内（expo-iap の SubscriptionOffer の一部） */
type OfferInput = {
  basePlanIdAndroid?: string | null;
  offerTokenAndroid?: string | null;
  displayPrice: string;
  pricingPhasesAndroid?: { pricingPhaseList: PricingPhase[] } | null;
};

/** プランの期間ごとの、Google Play の請求の間隔（ISO 8601。毎年は P1Y） */
const BILLING_PERIODS: Record<MembershipPlanMonths, readonly string[]> = {
  1: ["P1M"],
  3: ["P3M"],
  6: ["P6M"],
  12: ["P1Y", "P12M"],
};

/** 料金の段が、そのプランの期間と額（日本円・税込み）と同じか */
function matchesPlan(phase: PricingPhase, months: MembershipPlanMonths): boolean {
  return (
    phase.priceCurrencyCode === "JPY" &&
    Number(phase.priceAmountMicros) === membershipPlan(months).totalYen * 1_000_000 &&
    BILLING_PERIODS[months].includes(phase.billingPeriod ?? "")
  );
}

/**
 * 基本プラン（ID で見分ける。設計判断 131）ごとに、基本の案内（料金が1段だけ）を選ぶ。なければその基本プランの最初の案内。
 * 続けて払う料金の期間と額が料金の一覧と違う基本プランと、知らない基本プランは出さない
 */
function chooseOffers(offers: readonly OfferInput[]): StoreOffer[] {
  return MEMBERSHIP_PLAN_MONTHS.flatMap((months) => {
    const usable = offers.filter(
      (offer) =>
        offer.offerTokenAndroid && offer.basePlanIdAndroid === GOOGLE_PLAY_BASE_PLAN_IDS[months],
    );
    const base =
      usable.find((offer) => offer.pricingPhasesAndroid?.pricingPhaseList.length === 1) ??
      usable[0];
    const phases = base?.pricingPhasesAndroid?.pricingPhaseList ?? [];
    const recurring = phases[phases.length - 1];
    if (!base?.offerTokenAndroid || !recurring || !matchesPlan(recurring, months)) return [];
    return [{ months, price: recurring.formattedPrice, offerToken: base.offerTokenAndroid }];
  });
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
    loadOffers: async (productId) => {
      const products = await iap.fetchProducts({ skus: [productId], type: "subs" });
      const product = (products ?? []).find(
        (item) => item.id === productId && item.platform === "android" && item.type === "subs",
      );
      return product && "subscriptionOffers" in product
        ? chooseOffers(product.subscriptionOffers ?? [])
        : [];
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
 * 申し込みの準備：サーバーから商品と購入に付ける ID をもらい、Google Play からプランの料金を読む。
 * 申し込めない（Android でない・準備中・女性・すでに有料会員・Google Play につながらない・出せるプランがない）ときは null
 */
export async function prepareMembership(
  api: MembershipApi,
  deps: StoreDeps,
): Promise<MembershipOffers | null> {
  if (deps.platform !== "android") return null;
  try {
    const account = await api.googlePlayAccount();
    if (!(await deps.connect())) return null;
    const offers = await deps.loadOffers(account.productId);
    return offers.length > 0 ? { ...account, offers } : null;
  } catch {
    return null;
  }
}

/** 選んだプランを Google Play で購入して、サーバーで確かめる */
export async function buyMembership(
  api: MembershipApi,
  deps: StoreDeps,
  account: Pick<MembershipOffers, "productId" | "accountId">,
  offer: StoreOffer,
): Promise<PurchaseOutcome> {
  try {
    const purchase = await deps.purchase({
      productId: account.productId,
      offerToken: offer.offerToken,
      accountId: account.accountId,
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
  /** 出せるプラン（空のあいだは読み込み中か、申し込めない） */
  offers: StoreOffer[];
  /** 選んでいるプラン（はじめは月額。月額がなければ最初のプラン） */
  selected: StoreOffer | null;
  select: (months: MembershipPlanMonths) => void;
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
  const [prepared, setPrepared] = useState<MembershipOffers | null>(null);
  const [selectedMonths, setSelectedMonths] = useState<MembershipPlanMonths | null>(null);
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
      const ready = await prepareMembership(api, depsRef.current);
      if (!active || !ready) return;
      if (await restoreMembership(api, depsRef.current, ready.productId)) {
        if (active) subscribedRef.current();
        return;
      }
      if (active) setPrepared(ready);
    })();
    return () => {
      active = false;
    };
  }, [api, enabled]);

  const offers = prepared?.offers ?? [];
  const selected =
    offers.find((offer) => offer.months === selectedMonths) ??
    offers.find((offer) => offer.months === 1) ??
    offers[0] ??
    null;

  const select = useCallback((months: MembershipPlanMonths) => setSelectedMonths(months), []);

  const buy = useCallback(async () => {
    if (!prepared || !selected || busy) return;
    setBusy(true);
    setMessage(null);
    const outcome = await buyMembership(api, depsRef.current, prepared, selected);
    setBusy(false);
    if (outcome.kind === "subscribed") subscribedRef.current();
    else if (outcome.kind === "pending") {
      setMessage(
        "お支払いの手続きが済むと、有料会員になります（Google Play からお知らせが届きます）。",
      );
    } else if (outcome.kind === "failed") setMessage(outcome.message);
  }, [api, busy, prepared, selected]);

  return { offers, selected, select, busy, message, buy };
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

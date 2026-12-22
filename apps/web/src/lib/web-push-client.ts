import { webPushToken } from "@sakini/shared";
import { api } from "@/lib/api-client";

/**
 * iPhone への通知（設計判断 252）の、ブラウザの側。
 * iPhone・iPad の Safari は、ホーム画面に追加した Web だけが通知を受け取れる（iOS 16.4 以降）
 */
export type WebPushState =
  /** iPhone・iPad ではない（何も出さない） */
  | "hidden"
  /** まだホーム画面に追加していない */
  | "install"
  /** 通知に対応していない iOS */
  | "unsupported"
  | "denied"
  | "off"
  | "on";

type Device = { userAgent: string; maxTouchPoints: number };

/** iPad の Safari は Mac と名乗るので、指で触れる画面かどうかで見分ける */
export function isAppleMobile({ userAgent, maxTouchPoints }: Device): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const encode = (buffer: ArrayBuffer | null | undefined): string =>
  buffer
    ? btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "")
    : "";

export function subscriptionToken(subscription: PushSubscription): string {
  return webPushToken({
    endpoint: subscription.endpoint,
    p256dh: encode(subscription.getKey("p256dh")),
    auth: encode(subscription.getKey("auth")),
  });
}

/** いまの状態を調べ、押したときにすぐ購読できるよう、サービスワーカーを先に用意する */
export async function prepareWebPush(
  publicKey: string,
): Promise<{ state: WebPushState; registration?: ServiceWorkerRegistration }> {
  if (!isAppleMobile(navigator)) return { state: "hidden" };
  if (!isStandalone()) return { state: "install" };
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    return { state: "unsupported" };
  }
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  if (Notification.permission === "denied") return { state: "denied", registration };
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return { state: "off", registration };
  // サーバーの鍵を替えた後は、前の鍵の購読には届かないので、もう一度押してもらう
  if (encode(subscription.options.applicationServerKey) !== publicKey) {
    await subscription.unsubscribe();
    return { state: "off", registration };
  }
  // 宛先を登録し直す（別の人でログインし直したとき・登録に失敗していたとき）
  await api.registerPushToken({ token: subscriptionToken(subscription), platform: "web" });
  return { state: "on", registration };
}

/** 押した直後に呼ぶ（Safari は、押した操作の中でしか許可を聞けない） */
export async function enableWebPush(
  registration: ServiceWorkerRegistration,
  publicKey: string,
): Promise<"on" | "denied"> {
  let subscription: PushSubscription;
  try {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
  } catch (error) {
    if (Notification.permission === "denied") return "denied";
    throw error;
  }
  try {
    await api.registerPushToken({ token: subscriptionToken(subscription), platform: "web" });
    // アプリの設定などでプッシュ通知を止めていたら、届くようにする
    await api.updateSettings({ pushNotifications: true });
  } catch (error) {
    // 登録できなかった購読を残すと、画面は「届けます」なのに届かない
    await subscription.unsubscribe().catch(() => false);
    throw error;
  }
  return "on";
}

/** この端末の宛先を消す（止めるとき・ログアウトするとき） */
export async function disableWebPush(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  // どちらかが失敗しても、もう片方で届かなくなる
  const results = await Promise.allSettled([
    api.unregisterPushToken({ token: subscriptionToken(subscription) }),
    subscription.unsubscribe(),
  ]);
  if (results.every((r) => r.status === "rejected")) throw new Error("web push disable failed");
}

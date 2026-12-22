import "server-only";
import { WEB_PUSH_PREFIX } from "@sakini/shared";
import { publicEnv } from "@/lib/env";
import { sendExpoPush, type PushMessage, type PushResult } from "@/lib/expo-push";
import { serverEnv } from "@/lib/server-env";
import { sendWebPush, vapidPublicKey } from "@/lib/web-push";

/** 使っている送り方（アプリは Expo、iPhone の Web は Apple。設計判断 102・252） */
export type PushSettings = {
  expo: { accessToken: string } | null;
  web: { privateKey: string; subject: string } | null;
};

/** どちらも使っていなければ null（何も送らない） */
export function pushSettings(): PushSettings | null {
  const { pushEnabled, expoAccessToken, vapidPrivateKey } = serverEnv;
  if (!pushEnabled && !vapidPrivateKey) return null;
  return {
    expo: pushEnabled ? { accessToken: expoAccessToken } : null,
    web: vapidPrivateKey ? { privateKey: vapidPrivateKey, subject: publicEnv.siteUrl } : null,
  };
}

/** 画面に渡す公開鍵。使っていないか、鍵の形が違うときは null（画面に出さない） */
export function webPushPublicKey(): string | null {
  const { vapidPrivateKey } = serverEnv;
  if (!vapidPrivateKey) return null;
  try {
    return vapidPublicKey(vapidPrivateKey);
  } catch {
    console.error("[web-push] VAPID_PRIVATE_KEY is not valid");
    return null;
  }
}

const NONE: PushResult = { sent: 0, failed: 0, unregistered: [] };

/** 宛先の形で送り方を分けて送る。使っていない送り方の宛先には、何もしない */
export async function sendPush(
  messages: readonly PushMessage[],
  settings: PushSettings,
): Promise<PushResult> {
  const isWeb = (m: PushMessage) => m.to.startsWith(WEB_PUSH_PREFIX);
  const app = messages.filter((m) => !isWeb(m));
  const web = messages.filter(isWeb);
  const results = await Promise.all([
    settings.expo && app.length > 0
      ? sendExpoPush(app, settings.expo.accessToken ? settings.expo : {})
      : NONE,
    settings.web && web.length > 0 ? sendWebPush(web, settings.web) : NONE,
  ]);
  return {
    sent: results[0].sent + results[1].sent,
    failed: results[0].failed + results[1].failed,
    unregistered: [...results[0].unregistered, ...results[1].unregistered],
  };
}

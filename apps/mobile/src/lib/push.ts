import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { Platform } from "react-native";
import type { AppApi } from "./api";

/**
 * アプリのプッシュ通知（設計判断 102）。
 * 宛先（Expo の push token）をサーバーに登録し、AIマッチングと未読のメッセージのお知らせを受け取る。
 * EAS のプロジェクト ID（app.config の extra.eas.projectId。ビルドの時の EAS_PROJECT_ID）がないビルドでは
 * 何もしない（宛先を作れないため）。通知を開いたときは、決まった形のアプリの中の行き先にだけ移る
 */

/** サーバーが送るときの Android の通知のチャンネル（apps/worker/src/sakini_worker/push.py と合わせる） */
export const ANDROID_CHANNEL_ID = "default";

export type PushStatus = "registered" | "unsupported" | "not_configured" | "denied" | "failed";

export type PushDeps = {
  platform: string;
  projectId: string | null;
  setChannel: () => Promise<unknown>;
  getPermissions: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  requestPermissions: () => Promise<{ granted: boolean }>;
  getToken: (projectId: string) => Promise<string>;
};

/** EAS のプロジェクト ID（ないときは null） */
export function easProjectId(extra: unknown = Constants.expoConfig?.extra): string | null {
  const eas = typeof extra === "object" && extra !== null ? (extra as { eas?: unknown }).eas : null;
  const id =
    typeof eas === "object" && eas !== null ? (eas as { projectId?: unknown }).projectId : null;
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

export function defaultPushDeps(): PushDeps {
  return {
    platform: Platform.OS,
    projectId: easProjectId(),
    setChannel: () =>
      Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: "お知らせ",
        importance: AndroidImportance.DEFAULT,
      }),
    getPermissions: () => Notifications.getPermissionsAsync(),
    requestPermissions: () => Notifications.requestPermissionsAsync(),
    getToken: async (projectId) => (await Notifications.getExpoPushTokenAsync({ projectId })).data,
  };
}

/**
 * プッシュ通知の宛先を登録する。まだ許可を聞いていなければ、ここで聞く（断られたら登録しない）。
 * 失敗してもアプリの動きは止めない（結果だけを返す）
 */
export async function registerForPush(
  api: Pick<AppApi, "registerPushToken">,
  deps: PushDeps = defaultPushDeps(),
): Promise<PushStatus> {
  const platform = deps.platform;
  if (platform !== "android" && platform !== "ios") return "unsupported";
  if (!deps.projectId) return "not_configured";
  try {
    // サーバーは Android のチャンネル default を指定して送るので、先に作っておく
    if (platform === "android") await deps.setChannel();
    const current = await deps.getPermissions();
    const granted =
      current.granted || (current.canAskAgain && (await deps.requestPermissions()).granted);
    if (!granted) return "denied";
    const token = await deps.getToken(deps.projectId);
    await api.registerPushToken({ token, platform });
    return "registered";
  } catch {
    return "failed";
  }
}

/**
 * ログアウトする前に、この端末の宛先を消す（ほかの人がこの端末でログインするまで、通知が届かないように）。
 * 許可がない・宛先を作れないときは何もしない。失敗してもログアウトは続ける
 */
export async function forgetPushToken(
  api: Pick<AppApi, "unregisterPushToken">,
  deps: PushDeps = defaultPushDeps(),
): Promise<void> {
  if (!deps.projectId || (deps.platform !== "android" && deps.platform !== "ios")) return;
  try {
    const permission = await deps.getPermissions();
    if (!permission.granted) return;
    const token = await deps.getToken(deps.projectId);
    await api.unregisterPushToken({ token });
  } catch {
    // 宛先が残っても、次にこの端末でログインした人に移る
  }
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NOTIFICATION_PATH = new RegExp(`^/(?:proposals|messages)(?:/${UUID})?$`, "i");

/** Web の行き先のうち、アプリではホームに出すもの（ホーム・登録の続き。設計判断 244） */
const HOME_NOTIFICATION_PATHS = new Set(["/home", "/onboarding"]);

/** 通知を開いたときに移る、アプリの中の行き先。決まった形（お相手・メッセージ・ホーム）でなければ null */
export function notificationPath(data: unknown): string | null {
  const url = typeof data === "object" && data !== null ? (data as { url?: unknown }).url : null;
  if (typeof url !== "string") return null;
  if (HOME_NOTIFICATION_PATHS.has(url)) return "/";
  return NOTIFICATION_PATH.test(url) ? url : null;
}

type LastResponseHook = () => Notifications.NotificationResponse | null | undefined;

const noLastResponse: LastResponseHook = () => null;

/**
 * 開いた通知を読むフック（通知を開いたら、その画面へ移るため）。開発用の Web では通知の部品を使えず、
 * 呼ぶと画面ごと落ちるので、いつも null を返すものにする。どちらにするかは起動のときに決まり、変わらない
 */
export function lastNotificationResponseHook(platform: string = Platform.OS): LastResponseHook {
  return platform === "android" || platform === "ios"
    ? Notifications.useLastNotificationResponse
    : noLastResponse;
}

export const useLastNotificationResponse = lastNotificationResponseHook();

/** いま開いているチャットの行き先（/messages/{id}。小文字）。開いていなければ null */
let openChatPath: string | null = null;

function chatPath(matchId: string): string {
  return `/messages/${matchId}`.toLowerCase();
}

/** チャットの画面を開いたときに呼ぶ（設計判断 178） */
export function setOpenChat(matchId: string): void {
  openChatPath = chatPath(matchId);
}

/** チャットの画面を離れたときに呼ぶ（別のチャットを開いた後に呼ばれても、そちらは消さない） */
export function clearOpenChat(matchId: string): void {
  if (openChatPath === chatPath(matchId)) openChatPath = null;
}

/**
 * アプリを開いている間に届いた通知を、画面の上に出すか。開いているチャットの新着は、もう画面に出ているので
 * 出さない（送った直後にすぐ届くプッシュ通知と重ならないように。設計判断 178）。ほかの通知は出す
 */
export function shouldPresentNotification(
  data: unknown,
  openPath: string | null = openChatPath,
): boolean {
  if (openPath === null) return true;
  return notificationPath(data)?.toLowerCase() !== openPath;
}

/** アプリを開いている間に届いた通知も、画面の上に出す（開いているチャットの新着は除く。開発用の Web では何もしない） */
export function showNotificationsInForeground(platform: string = Platform.OS): void {
  if (platform !== "android" && platform !== "ios") return;
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const show = shouldPresentNotification(notification.request.content.data);
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: show,
        shouldSetBadge: false,
      };
    },
  });
}

import "server-only";

/**
 * アプリのプッシュ通知を、Expo のプッシュ通知サービスへ送る（設計判断 102・178）。
 * 送り先・1回の件数・通知の形は、ワーカー（apps/worker/src/sakini_worker/push.py）と同じ。
 *   POST https://exp.host/--/api/v2/push/send に、1回100件までの配列で送る
 * 失敗しても例外にせず、数を返す。届かなくなった宛先（DeviceNotRegistered）は結果で返し、呼び出し側が消す。
 * 通知には、お相手の名前と件数だけを書く（メッセージの中身は送らない）。宛先はログに出さない
 */

export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
/** 1回に送る数の上限（Expo の公式のサーバー用 SDK の pushNotificationChunkLimit） */
const CHUNK_SIZE = 100;
/** アプリが作る Android の通知のチャンネル（apps/mobile/src/lib/push.ts と合わせる） */
const ANDROID_CHANNEL_ID = "default";
/** 送るのを待つ長さ。超えたら送れなかった扱いにする（10分ごとのジョブがあとで送る） */
const TIMEOUT_MS = 10_000;

export type PushMessage = {
  /** Expo の push token */
  to: string;
  title: string;
  body: string;
  /** 通知を開いたときのアプリの中の行き先（/messages/{id} など） */
  url: string;
};

export type PushResult = {
  sent: number;
  failed: number;
  /** 届かなくなった宛先（アプリを消した端末など）。呼び出し側が消す */
  unregistered: string[];
};

export type PushOptions = {
  /** Expo のアクセストークン（安全の設定を強めたときだけ。空なら付けない） */
  accessToken?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

function payload(message: PushMessage) {
  return {
    to: message.to,
    title: message.title,
    body: message.body,
    data: { url: message.url },
    sound: "default",
    priority: "high",
    channelId: ANDROID_CHANNEL_ID,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function sendExpoPush(
  messages: readonly PushMessage[],
  options: PushOptions = {},
): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, unregistered: [] };
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;

  for (let start = 0; start < messages.length; start += CHUNK_SIZE) {
    const chunk = messages.slice(start, start + CHUNK_SIZE);
    let status = 0;
    let body: unknown = null;
    try {
      const response = await fetchImpl(EXPO_SEND_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(chunk.map(payload)),
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
      status = response.status;
      if (status === 200) body = await response.json();
    } catch (error) {
      console.warn("[push] request failed", error instanceof Error ? error.name : "unknown");
      result.failed += chunk.length;
      continue;
    }
    const tickets = isRecord(body) && Array.isArray(body.data) ? body.data : null;
    if (status !== 200 || !tickets || (isRecord(body) && body.errors)) {
      console.warn("[push] request was rejected", status);
      result.failed += chunk.length;
      continue;
    }
    chunk.forEach((message, index) => {
      const ticket: unknown = tickets[index];
      if (isRecord(ticket) && ticket.status === "ok") {
        result.sent += 1;
        return;
      }
      result.failed += 1;
      const details = isRecord(ticket) && isRecord(ticket.details) ? ticket.details : null;
      const error = details?.error;
      if (error === "DeviceNotRegistered") {
        result.unregistered.push(message.to);
      } else {
        console.warn("[push] was not accepted", typeof error === "string" ? error : "unknown");
      }
    });
  }
  return result;
}

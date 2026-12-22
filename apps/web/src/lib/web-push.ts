import "server-only";
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
  type ECDH,
} from "node:crypto";
import { parseWebPushToken, type WebPushSubscription } from "@sakini/shared";
import type { PushMessage, PushResult } from "@/lib/expo-push";

/**
 * iPhone への通知（Web のプッシュ通知。設計判断 252）。Apple のプッシュ通知のサービスへ、宛先ごとに送る。
 *   中身：RFC 8291（aes128gcm）で、宛先のブラウザだけが読める形にする（Apple にも読めない）
 *   署名：RFC 8292（VAPID）。このサーバーから送ったことを示す
 * ワーカー（apps/worker/src/sakini_worker/web_push.py）と同じ作り。送り先は parseWebPushToken が Apple だけに限る。
 * 失敗しても例外にせず、数を返す。期限の切れた宛先（404・410）は結果で返し、呼び出し側が消す。宛先はログに出さない
 */

const TIMEOUT_MS = 10_000;
/** 届けるのを待ってもらう長さ（端末の電源が切れているときなど）。1日 */
const TTL_SECONDS = 24 * 60 * 60;
/** 署名の期限（決まりは24時間まで） */
const JWT_SECONDS = 12 * 60 * 60;
const RECORD_SIZE = 4096;

export type WebPushOptions = {
  privateKey: string;
  /** 連絡先（サイトの URL。https） */
  subject: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");

function keyPair(privateKey: string): ECDH {
  const key = Buffer.from(privateKey, "base64url");
  if (key.length !== 32) throw new Error("VAPID_PRIVATE_KEY の長さが正しくありません");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(key);
  return ecdh;
}

/** 画面（PushManager.subscribe）に渡す公開鍵。秘密鍵から作るので、別の設定は要らない */
export function vapidPublicKey(privateKey: string): string {
  return keyPair(privateKey).getPublicKey("base64url");
}

/** 通知の中身を、宛先のブラウザだけが読める形にする（RFC 8291）。test は公式の例で確かめるときだけ渡す */
export function encryptPayload(
  plaintext: string,
  subscription: Pick<WebPushSubscription, "p256dh" | "auth">,
  test?: { salt: Buffer; privateKey: string },
): Buffer {
  const receiver = Buffer.from(subscription.p256dh, "base64url");
  const sender = test ? keyPair(test.privateKey) : createECDH("prime256v1");
  if (!test) sender.generateKeys();
  const senderPublic = sender.getPublicKey();
  const salt = test?.salt ?? randomBytes(16);
  const derive = (key: Buffer, saltValue: Buffer, info: Buffer | string, length: number) =>
    Buffer.from(hkdfSync("sha256", key, saltValue, info, length));

  const ikm = derive(
    sender.computeSecret(receiver),
    Buffer.from(subscription.auth, "base64url"),
    Buffer.concat([Buffer.from("WebPush: info\0"), receiver, senderPublic]),
    32,
  );
  const cipher = createCipheriv(
    "aes-128-gcm",
    derive(ikm, salt, "Content-Encoding: aes128gcm\0", 16),
    derive(ikm, salt, "Content-Encoding: nonce\0", 12),
  );
  const header = Buffer.alloc(5);
  header.writeUInt32BE(RECORD_SIZE, 0);
  header.writeUInt8(senderPublic.length, 4);
  // 末尾の 0x02 は「最後の区切り」の印（RFC 8188）
  const body = Buffer.concat([cipher.update(`${plaintext}\x02`, "utf8"), cipher.final()]);
  return Buffer.concat([salt, header, senderPublic, body, cipher.getAuthTag()]);
}

/** 送り先ごとの署名（RFC 8292） */
export function vapidAuthorization(
  endpoint: string,
  { privateKey, subject }: Pick<WebPushOptions, "privateKey" | "subject">,
  now = Date.now(),
): string {
  const point = keyPair(privateKey).getPublicKey();
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: privateKey,
      x: b64(point.subarray(1, 33)),
      y: b64(point.subarray(33)),
    },
  });
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + JWT_SECONDS,
    sub: subject,
  };
  const unsigned = `${b64(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${b64(JSON.stringify(claims))}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64(signature)}, k=${b64(point)}`;
}

export async function sendWebPush(
  messages: readonly PushMessage[],
  options: WebPushOptions,
): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, unregistered: [] };
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  await Promise.all(
    messages.map(async ({ to, title, body, url }) => {
      try {
        const subscription = parseWebPushToken(to);
        if (!subscription) throw new Error("invalid subscription");
        const response = await fetchImpl(subscription.endpoint, {
          method: "POST",
          headers: {
            Authorization: vapidAuthorization(subscription.endpoint, options),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(TTL_SECONDS),
            Urgency: "high",
          },
          body: new Uint8Array(encryptPayload(JSON.stringify({ title, body, url }), subscription)),
          redirect: "error",
          signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
        });
        if (response.ok) {
          result.sent += 1;
          return;
        }
        result.failed += 1;
        if (response.status === 404 || response.status === 410) result.unregistered.push(to);
        else console.warn("[web-push] was not accepted", response.status);
      } catch (error) {
        result.failed += 1;
        console.warn("[web-push] request failed", error instanceof Error ? error.name : "unknown");
      }
    }),
  );
  return result;
}

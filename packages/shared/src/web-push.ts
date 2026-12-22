/**
 * iPhone への通知（Web のプッシュ通知。設計判断 252）。
 * iPhone でホーム画面に追加した Web だけに出す。Android はアプリの通知があるので出さない。
 * 宛先は1つの文字列「webpush:<公開鍵>:<認証の値>:<送り先のURL>」にして、アプリの宛先と同じ所に保存する
 * （ワーカーの web_push.py も同じ形を読む）
 */
export const WEB_PUSH_PREFIX = "webpush:";
/** 宛先の長さの上限（DB の push_tokens の決まりと同じ） */
export const WEB_PUSH_TOKEN_MAX_LENGTH = 1000;

export type WebPushSubscription = {
  /** 送り先（Apple のプッシュ通知のサービス） */
  endpoint: string;
  /** ブラウザの公開鍵（P-256。65バイトの base64url） */
  p256dh: string;
  /** 認証の値（16バイトの base64url） */
  auth: string;
};

/**
 * 送り先を Apple のサービスだけに限る（サーバーが、利用者の決めた URL へ送らないように）。
 * Apple の資料が示す送り先は https://*.push.apple.com
 */
const ENDPOINT = /^https:\/\/(?:[a-z0-9-]+\.)+push\.apple\.com\/[\x21-\x7e]+$/;
const P256DH = /^B[A-Za-z0-9_-]{86}$/;
const AUTH = /^[A-Za-z0-9_-]{22}$/;

export function webPushToken({ endpoint, p256dh, auth }: WebPushSubscription): string {
  return `${WEB_PUSH_PREFIX}${p256dh}:${auth}:${endpoint}`;
}

/** 宛先の文字列を読む。形が違えば null */
export function parseWebPushToken(token: string): WebPushSubscription | null {
  if (!token.startsWith(WEB_PUSH_PREFIX) || token.length > WEB_PUSH_TOKEN_MAX_LENGTH) return null;
  const [p256dh = "", auth = "", ...rest] = token.slice(WEB_PUSH_PREFIX.length).split(":");
  const endpoint = rest.join(":");
  if (!P256DH.test(p256dh) || !AUTH.test(auth) || !ENDPOINT.test(endpoint)) return null;
  return { endpoint, p256dh, auth };
}

export const WEB_PUSH_TEXT = {
  title: "iPhoneに通知を届ける",
  description: "AIマッチングやメッセージが届いたら、iPhoneの通知でお知らせします。",
  /** ホーム画面に追加していない人への手順 */
  installLead: "iPhoneで通知を受け取るには、Sakiniをホーム画面に追加してください。",
  installSummary: "追加のしかた",
  installSteps: [
    "Safariでこの画面を開き、「共有」を押す（ページメニューの中にあることもあります）",
    "「ホーム画面に追加」を選び、「ウェブアプリとして開く」をオンにして「追加」を押す",
    "ホーム画面のSakiniを開き、もう一度ログインする（メールに届くコードでもログインできます）",
    "設定の「iPhoneに通知を届ける」で「通知を受け取る」を押す",
  ],
  enable: "通知を受け取る",
  enabled: "このiPhoneに通知を届けます。",
  disable: "このiPhoneへの通知を止める",
  denied:
    "通知が許可されていません。iPhoneの「設定」→「通知」でSakiniを選び、「通知を許可」をオンにしてください。",
  unsupported: "このiPhoneでは通知を使えません。iOSを16.4以上に更新してください。",
  failed: "設定できませんでした。時間をおいて、もう一度お試しください。",
  later: "あとで",
} as const;

/** ホームの案内を閉じたことを覚える、端末の保存先の名前 */
export const WEB_PUSH_DISMISSED_KEY = "sakini.web-push.dismissed";

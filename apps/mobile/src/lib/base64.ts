const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 文字コード → 6ビットの値（Base64 の文字でなければ 255） */
const LOOKUP = (() => {
  const table = new Uint8Array(128).fill(255);
  for (let i = 0; i < ALPHABET.length; i += 1) table[ALPHABET.charCodeAt(i)] = i;
  return table;
})();

/**
 * Base64 をバイト列（ArrayBuffer）にする。画像を Storage へ送るときに使う。
 * React Native では Blob・File・FormData での送信がうまく動かないため、Supabase は ArrayBuffer で送る方法を勧めている。
 * 改行・空白・末尾の「=」は無視する。Base64 でない文字があれば例外を投げる。
 */
export function base64ToArrayBuffer(input: string): ArrayBuffer {
  const text = input.replace(/[\s=]/g, "");
  if (/[^A-Za-z0-9+/]/.test(text) || text.length % 4 === 1) {
    throw new Error("Base64 の形が正しくありません");
  }
  const sextet = (index: number): number =>
    index < text.length ? (LOOKUP[text.charCodeAt(index)] ?? 0) : 0;

  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let out = 0;
  for (let i = 0; i < text.length; i += 4) {
    const triple = (sextet(i) << 18) | (sextet(i + 1) << 12) | (sextet(i + 2) << 6) | sextet(i + 3);
    bytes[out++] = (triple >> 16) & 0xff;
    if (i + 2 < text.length) bytes[out++] = (triple >> 8) & 0xff;
    if (i + 3 < text.length) bytes[out++] = triple & 0xff;
  }
  return bytes.buffer;
}

const URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * バイト列を Base64URL にする（「+」「/」の代わりに「-」「_」を使い、末尾の「=」を付けない。RFC 4648 の 5 節）。
 * Google でのログインの PKCE の鍵と、その SHA-256 を送る形（RFC 7636。設計判断 210）
 */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const rest = bytes.length - i;
    const triple = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += URL_ALPHABET.charAt((triple >> 18) & 63) + URL_ALPHABET.charAt((triple >> 12) & 63);
    if (rest > 1) out += URL_ALPHABET.charAt((triple >> 6) & 63);
    if (rest > 2) out += URL_ALPHABET.charAt(triple & 63);
  }
  return out;
}

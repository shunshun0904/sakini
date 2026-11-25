import "server-only";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redactError, type Database } from "@sakini/shared";

/**
 * 不正な複数アカウントを見つけるための、端末と通信元の記録（設計判断 100）。
 * 値はそのまま残さず、鍵付きのハッシュ（HMAC-SHA256）にする。鍵（ACCOUNT_SIGNAL_SECRET）はサーバーだけが持つので、
 * 記録から元の端末 ID や IP アドレスは分からない（同じ値どうしが、同じハッシュになることだけが分かる）。
 * 記録に失敗しても、利用者の操作は止めない
 */
export type SignalKind = "device" | "ip";

/** 手元と CI だけで使う鍵（本番では ACCOUNT_SIGNAL_SECRET がなければ記録しない） */
const LOCAL_SECRET = "sakini-local-only-account-signal-secret-0000";

export function signalSecret(env: {
  ACCOUNT_SIGNAL_SECRET?: string;
  APP_ENV?: string;
}): string | null {
  const secret = env.ACCOUNT_SIGNAL_SECRET?.trim();
  if (secret && secret.length >= 32) return secret;
  return env.APP_ENV === "production" ? null : LOCAL_SECRET;
}

export function signalHash(kind: SignalKind, value: string, secret: string): string {
  return createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex");
}

/** 手がかりにならない IPv4（自分の端末・家や会社の中の住所・リンクローカル・通信事業者の共有の住所） */
function isPrivateIpv4(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * 記録する IP の形。IPv4 はそのまま、IPv6 は前半の64ビット（同じ回線でも後半が変わるため）。
 * IP でないもの（"unknown" など）と、手がかりにならない住所（手元の 127.0.0.1、家や会社の中の住所など）は null
 */
export function normalizeIp(raw: string): string | null {
  const ip = raw.trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");
  const version = isIP(ip);
  if (version === 4) return isPrivateIpv4(ip) ? null : ip;
  if (version !== 6) return null;
  // 自分の端末（::1）・未指定（::）・リンクローカル（fe80::/10）・家や会社の中の住所（fc00::/7）
  if (/^(::1?|f[cd][0-9a-f]{0,2}:.*|fe[89ab][0-9a-f]?:.*)$/i.test(ip)) return null;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/** 端末と通信元を記録する（どちらか一方だけでもよい） */
export async function recordAccountSignals(
  admin: SupabaseClient<Database>,
  userId: string,
  signals: { ip?: string | null; deviceId?: string | null },
): Promise<void> {
  const secret = signalSecret({
    ACCOUNT_SIGNAL_SECRET: process.env.ACCOUNT_SIGNAL_SECRET,
    APP_ENV: process.env.APP_ENV,
  });
  if (!secret) {
    console.error("[signals] ACCOUNT_SIGNAL_SECRET is not set: not recorded");
    return;
  }
  const values: [SignalKind, string][] = [];
  const ip = signals.ip ? normalizeIp(signals.ip) : null;
  if (ip) values.push(["ip", ip]);
  const device = signals.deviceId?.trim();
  if (device) values.push(["device", device]);
  for (const [kind, value] of values) {
    const { error } = await admin.rpc("record_account_signal", {
      p_user_id: userId,
      p_kind: kind,
      p_hash: signalHash(kind, value, secret),
    });
    if (error) console.error("[signals] failed to record", redactError(error));
  }
}

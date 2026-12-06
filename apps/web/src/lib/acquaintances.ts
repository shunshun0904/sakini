import "server-only";
import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ACQUAINTANCE_KEY_VERSION,
  ACQUAINTANCE_KINDS,
  normalizeOrganizationName,
  type AcquaintanceItem,
  type AcquaintanceKind,
  type Database,
} from "@sakini/shared";
import { signalSecret } from "./account-signals";

/**
 * 知り合いを避ける（設計判断 207）。会社・団体（勤務先や取引先など）と学校の名前を、表記の揺れをならして
 * （@sakini/shared の normalizeOrganizationName）鍵付きのハッシュ（HMAC-SHA256）にし、符号だけを DB に残す。
 * 符号から名前は分からない（同じ名前どうしが、同じ符号になることだけが分かる）。名前そのものは、どこにも残さない。
 *
 * 鍵は端末と通信元の記録（設計判断 100）・氏名の符号（設計判断 188）と同じ ACCOUNT_SIGNAL_SECRET。頭に用途と
 * ならし方の版の印（org:v1）を付けて、ほかの符号とは重ならないようにする。鍵を作り直すと、登録済みの名前どうしが
 * 重ならなくなる（登録し直してもらうしかない）ので、漏れたとき以外は作り直さない（docs/incident-response.md）
 */

/** 名前の符号（16進の64文字）。ならした名前が空なら null（入力の確かめで先にはじくので、ふだんは来ない） */
export function acquaintanceKey(name: string, secret: string): string | null {
  const normalized = normalizeOrganizationName(name);
  if (!normalized) return null;
  return createHmac("sha256", secret)
    .update(`${ACQUAINTANCE_KEY_VERSION}\n${normalized}`)
    .digest("hex");
}

/** 符号を作る鍵。本番で ACCOUNT_SIGNAL_SECRET がなければ null（登録を受け付けない） */
export function acquaintanceKeySecret(): string | null {
  return signalSecret({
    ACCOUNT_SIGNAL_SECRET: process.env.ACCOUNT_SIGNAL_SECRET,
    APP_ENV: process.env.APP_ENV,
  });
}

function isAcquaintanceKind(value: string): value is AcquaintanceKind {
  return (ACQUAINTANCE_KINDS as readonly string[]).includes(value);
}

/**
 * 自分が登録した名前の一覧（古い順）。名前は残していないので、種類と登録した日だけを返す。
 * supabase は本人のクライアント（RLS 付き）。DB 関数が本人（auth.uid()）の分だけを返す
 */
export async function loadAcquaintances(
  supabase: SupabaseClient<Database>,
): Promise<AcquaintanceItem[]> {
  const { data, error } = await supabase.rpc("list_my_acquaintance_keys");
  if (error) throw error;
  return (data ?? []).flatMap((row) =>
    isAcquaintanceKind(row.kind) ? [{ id: row.id, kind: row.kind, createdAt: row.created_at }] : [],
  );
}

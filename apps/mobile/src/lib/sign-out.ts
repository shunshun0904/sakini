import type { AppApi } from "@/lib/api";
import { lastLogins, type LastLoginStore } from "@/lib/last-login";
import { forgetPushToken } from "@/lib/push";
import type { AppSupabase } from "@/lib/supabase";

/** ログアウトしたことを、次に開くログインの画面で知らせるか（設計判断 160） */
let noticePending = false;

/**
 * この端末からログアウトする（設定と、利用できない人のホームから）。
 * プッシュ通知の宛先を先に消す（ログアウトの後は本人として消せないため。設計判断 102）。
 * ログアウトするとセッションが消え、画面は自動でログインの画面に切り替わる（_layout.tsx）。
 * 切り替わる前に印を付けておき、ログインの画面で「ログアウトしました。」と1回だけ出す。
 * ログアウトできなかったときは印を外す。戻り値はログアウトできたか
 */
export async function signOutHere(
  supabase: Pick<AppSupabase, "auth">,
  api: Pick<AppApi, "unregisterPushToken">,
): Promise<boolean> {
  await forgetPushToken(api);
  noticePending = true;
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) noticePending = false;
  return !error;
}

/**
 * すべての端末からログアウトする（設定から。設計判断 238）。ほかの端末のプッシュ通知の宛先も、サーバーで消える。
 * ほかの端末を切れなかったときは、この端末もログアウトせずに false を返す（切れたと思い込まないように）
 */
export async function signOutEverywhere(
  supabase: Pick<AppSupabase, "auth" | "rpc">,
): Promise<boolean> {
  const { error } = await supabase.rpc("sign_out_all_devices");
  if (error) return false;
  noticePending = true;
  // サーバーではもう切れている。端末に残ったログインの状態を消すと、ログインの画面に移る
  await supabase.auth.signOut({ scope: "local" });
  return true;
}

/**
 * 別のアカウントの注意から「ログアウトして◯◯でログインし直す」を選んだとき（設計判断 216）。
 * ログアウトできたら、前回のログインを前の方法に戻す（ログインの画面に、前の方法の案内と印が出る。Web の
 * /auth/signout?switch=previous と同じ）。ログアウトできなかったときは戻さない（同意の画面に注意を残す）
 */
export async function signOutToPreviousLogin(
  supabase: Pick<AppSupabase, "auth">,
  api: Pick<AppApi, "unregisterPushToken">,
  store: Pick<LastLoginStore, "switchBack"> = lastLogins,
): Promise<void> {
  if (await signOutHere(supabase, api)) await store.switchBack();
}

/** ログアウトしたことを知らせるか。読んだら印を外す（ログインの画面を開くたびに出さないように） */
export function takeSignedOutNotice(): boolean {
  const pending = noticePending;
  noticePending = false;
  return pending;
}

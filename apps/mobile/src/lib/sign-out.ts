import type { AppApi } from "@/lib/api";
import { forgetPushToken } from "@/lib/push";
import type { AppSupabase } from "@/lib/supabase";

/** ログアウトしたことを、次に開くログインの画面で知らせるか（設計判断 160） */
let noticePending = false;

/**
 * この端末からログアウトする（設定と、利用できない人のホームから）。
 * プッシュ通知の宛先を先に消す（ログアウトの後は本人として消せないため。設計判断 102）。
 * ログアウトするとセッションが消え、画面は自動でログインの画面に切り替わる（_layout.tsx）。
 * 切り替わる前に印を付けておき、ログインの画面で「ログアウトしました。」と1回だけ出す。
 * ログアウトできなかったときは印を外す
 */
export async function signOutHere(
  supabase: Pick<AppSupabase, "auth">,
  api: Pick<AppApi, "unregisterPushToken">,
): Promise<void> {
  await forgetPushToken(api);
  noticePending = true;
  const { error } = await supabase.auth.signOut();
  if (error) noticePending = false;
}

/** ログアウトしたことを知らせるか。読んだら印を外す（ログインの画面を開くたびに出さないように） */
export function takeSignedOutNotice(): boolean {
  const pending = noticePending;
  noticePending = false;
  return pending;
}

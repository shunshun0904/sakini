import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PATHS,
  canAccess,
  isActivityStale,
  parseDuplicateAccount,
  redactError,
  resolveNextPath,
  type AppPath,
  type Database,
  type OnboardingState,
} from "@sakini/shared";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Profile = Database["public"]["Tables"]["profiles"]["Row"];

export type LoadedState = OnboardingState & { profileRow: Profile };

/** 状態を読むのに使う、ログインした利用者（Supabase の Auth の user。getUser で読んだもの） */
export type OnboardingUser = { id: string; email?: string | null };

/**
 * 利用者のオンボーディング状態を読む（RLS 付きのクライアントで本人の行だけ）。
 * 同じメールの受信箱の前のアカウント（設計判断 185）も、本人の分だけ DB の関数で確かめる。
 * メールアドレスがあるか（設計判断 211）は、Supabase の Auth の利用者から読む（LINE・X などのログインでは空）
 */
export async function loadOnboardingState(
  supabase: SupabaseClient<Database>,
  user: OnboardingUser,
): Promise<LoadedState | null> {
  const userId = user.id;
  const [profileResult, verificationResult, personaResult, duplicateResult] = await Promise.all([
    supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle(),
    supabase
      .from("age_verifications")
      .select("status")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("agent_personas")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle(),
    supabase.rpc("my_duplicate_account"),
  ]);

  if (profileResult.error) throw profileResult.error;
  if (verificationResult.error) throw verificationResult.error;
  if (personaResult.error) throw personaResult.error;
  if (duplicateResult.error) throw duplicateResult.error;
  if (!profileResult.data) return null;

  return {
    profileRow: profileResult.data,
    profile: profileResult.data,
    latestAgeVerificationStatus: verificationResult.data?.status ?? null,
    hasActivePersona: personaResult.data !== null,
    duplicateAccount: parseDuplicateAccount(duplicateResult.data),
    hasEmail: Boolean(user.email),
  };
}

/**
 * ページ用のガード。未ログインならログインへ、画面のアクセス条件を満たさなければ次に進むべき画面へ移す。
 * returnTo はログイン後に戻る先（/proposals/{id} のように path と違うときに渡す）。
 */
export async function requirePageAccess(path: AppPath, returnTo: string = path) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect(`${PATHS.login}?next=${encodeURIComponent(returnTo)}`);

  const state = await loadOnboardingState(supabase, data.user);
  if (!state) redirect(PATHS.login);
  if (!canAccess(path, state)) redirect(resolveNextPath(state));

  // 開いたことを記録する（しばらく開いていない人は、毎晩の新しいAIマッチングの相手にしないため。設計判断 124・197）。
  // 書き込みを減らすため、前の記録から1時間たっていなければ呼ばない。記録できなくてもページは出す
  if (isActivityStale(state.profileRow.last_active_at)) {
    const { error } = await supabase.rpc("touch_activity");
    if (error) console.error("[activity] failed to record", redactError(error));
  }

  return { supabase, user: data.user, state };
}

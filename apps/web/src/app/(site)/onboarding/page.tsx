import { PATHS, resolveNextPath } from "@sakini/shared";
import { redirect } from "next/navigation";
import { loadOnboardingState } from "@/lib/onboarding";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** ログイン後の入口。状態を見て、次に進むべき画面へ移す */
export default async function OnboardingIndex() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect(PATHS.login);

  const state = await loadOnboardingState(supabase, data.user.id);
  if (!state) redirect(PATHS.login);
  redirect(resolveNextPath(state));
}

import { PATHS, emailRegistrationErrorText } from "@sakini/shared";
import { useRouter } from "expo-router";
import { useCallback, useEffect } from "react";
import { AppState } from "react-native";
import { EmailRegistrationView, type EmailCheckResult } from "@/components/email-registration";
import { RegistrationFrame } from "@/components/registration-frame";
import { useServices } from "@/lib/services";
import { signOutHere } from "@/lib/sign-out";
import type { AppSupabase } from "@/lib/supabase";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";

/** 確認を待っているメールアドレス（Supabase の user.new_email）を読む */
async function loadEmail({ supabase }: RegistrationContext) {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return { pendingEmail: data.user?.new_email ?? null };
}

/**
 * 登録が済んだかを、サーバーの利用者で確かめる。済んでいれば、端末のログインの状態を新しくする。
 * 新しいログインの状態にはメールアドレスが入り、登録の画面が読み直されて、次の画面（同意）へ移る
 */
async function checkRegistered(supabase: AppSupabase): Promise<EmailCheckResult> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user?.email) return "notYet";
  const refreshed = await supabase.auth.refreshSession();
  if (refreshed.error) throw refreshed.error;
  return "registered";
}

/**
 * メールアドレスの登録（Web の /onboarding/email と同じ。設計判断 211）。
 * LINE・X など、メールアドレスを受け取れないログインで入った人は、ここから登録の手続きを始める
 */
export default function EmailScreen() {
  const router = useRouter();
  const { supabase, api } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.email, loadEmail);

  const check = useCallback(() => checkRegistered(supabase), [supabase]);

  // メールのボタンをブラウザで押してアプリに戻ってきたら、登録が済んだかを確かめる
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [check]);

  return (
    <RegistrationFrame result={result} onReload={() => void reload()}>
      {(data) => (
        <EmailRegistrationView
          pendingEmail={data.pendingEmail}
          onSubmit={async (email) => {
            const { error } = await supabase.auth.updateUser({ email });
            if (error) throw new Error(emailRegistrationErrorText(error));
          }}
          onCheck={check}
          onOpenSettings={() => router.push("/settings")}
          onSignOut={() => void signOutHere(supabase, api)}
        />
      )}
    </RegistrationFrame>
  );
}

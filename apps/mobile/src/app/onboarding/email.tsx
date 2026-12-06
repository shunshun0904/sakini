import { PATHS, emailRegistrationErrorText, previousLoginToWarn } from "@sakini/shared";
import { useRouter } from "expo-router";
import { useCallback, useEffect } from "react";
import { AppState } from "react-native";
import { EmailRegistrationView, type EmailCheckResult } from "@/components/email-registration";
import { OtherAccountNotice } from "@/components/last-login";
import { RegistrationFrame } from "@/components/registration-frame";
import { useLastLogin } from "@/lib/last-login";
import { oauthSignInProviders } from "@/lib/oauth-sign-in";
import { useServices } from "@/lib/services";
import { signOutHere, signOutToPreviousLogin } from "@/lib/sign-out";
import type { AppSupabase } from "@/lib/supabase";
import { useRegistrationScreen, type RegistrationContext } from "@/lib/use-registration";

/**
 * 確認を待っているメールアドレス（Supabase の user.new_email）と、登録の途中（まだ同意していない）かを読む。
 * 登録の途中なら、前回この端末で別の方法でログインしていたときの注意を出す（Web と同じ。設計判断 216）
 */
async function loadEmail({ supabase, state }: RegistrationContext) {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return {
    pendingEmail: data.user?.new_email ?? null,
    newAccount: state.profile.consented_at === null,
  };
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
  const { supabase, api, config } = useServices();
  const { result, reload } = useRegistrationScreen(PATHS.email, loadEmail);
  const previousLogin = previousLoginToWarn(useLastLogin(), oauthSignInProviders(config));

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
          warning={
            data.newAccount && previousLogin ? (
              <OtherAccountNotice
                previous={previousLogin}
                onSwitchBack={() => signOutToPreviousLogin(supabase, api)}
              />
            ) : null
          }
        />
      )}
    </RegistrationFrame>
  );
}

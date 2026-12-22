import { emailChangeErrorText, type WithdrawalReason } from "@sakini/shared";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import { SettingsView } from "@/components/settings-view";
import { LoadingShape } from "@/components/loading-shape";
import { Button, Muted, Notice, Screen, Title } from "@/components/ui";
import { appVersionLabel } from "@/lib/app-update";
import { lastLogins } from "@/lib/last-login";
import { locationPermission, readApproximateCell } from "@/lib/location";
import { useServices, useSession } from "@/lib/services";
import { signOutEverywhere, signOutHere } from "@/lib/sign-out";
import { loadSettings, type SettingsData } from "@/lib/settings";
import { useSubscriptionManagement } from "@/lib/store-billing";
import { currentTermsVersion } from "@/lib/terms-version";
import { openWebPage } from "@/lib/web";

type Result = { status: "ready"; data: SettingsData } | { status: "missing" } | { status: "error" };

/** プロフィールの変更の画面（パスは Web と同じ。写真は質問票の写真の段から開く） */
const PROFILE_SCREENS = {
  questionnaire: "/onboarding/profile",
  agent: "/onboarding/agent",
  area: "/onboarding/area",
} as const;

/** 設定：メール通知・お相手探しのお休み・プロフィールの変更・規約など・ログアウト・退会（Web の /settings と同じ） */
export default function SettingsScreen() {
  const router = useRouter();
  const { supabase, api, config } = useServices();
  // Google Play の定期購入の管理（設計判断 106。この端末の Google アカウントで持っているときだけ）
  const manageSubscription = useSubscriptionManagement();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const sessionEmail = session?.user.email ?? null;
  const [result, setResult] = useState<Result | null>(null);

  const fetchSettings = useCallback(async (): Promise<Result | null> => {
    if (!userId) return null;
    try {
      const data = await loadSettings(supabase, userId, currentTermsVersion(api));
      return data ? { status: "ready", data } : { status: "missing" };
    } catch {
      return { status: "error" };
    }
  }, [supabase, api, userId]);

  useEffect(() => {
    let active = true;
    const refresh = () =>
      void fetchSettings().then((next) => {
        if (active && next) setResult(next);
      });
    refresh();
    // メールのボタン（ブラウザ）でメールアドレスの変更を確かめて戻ってきたら、新しいものを出す
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [fetchSettings]);

  // 変わった（登録した。設計判断 211）メールアドレスを、端末に残ったログインの状態にも写す
  const loadedEmail = result?.status === "ready" ? result.data.email : null;
  useEffect(() => {
    if (loadedEmail && loadedEmail !== sessionEmail) {
      void supabase.auth.refreshSession();
    }
  }, [supabase, loadedEmail, sessionEmail]);

  async function reload() {
    setResult(null);
    setResult(await fetchSettings());
  }

  async function signOut() {
    // プッシュ通知の宛先を消してからログアウトし、ログインの画面に「ログアウトしました」と出す（設計判断 102・160）
    await signOutHere(supabase, api);
  }

  async function deleteAccount(reasons: WithdrawalReason[], comment: string) {
    await api.deleteAccount({
      acknowledged: true,
      ...(reasons.length > 0 ? { reasons } : {}),
      ...(comment.trim() ? { comment } : {}),
    });
    // この端末に覚えた前回のログインの方法も消す（設計判断 216）
    await lastLogins.forget();
    // サーバーではログインがもう無効。端末に残ったログインの状態を消すと、ログインの画面に移る
    await supabase.auth.signOut({ scope: "local" });
  }

  return (
    <Screen>
      <Title title="設定" />
      {result === null ? <LoadingShape kind="rows" /> : null}
      {result?.status === "error" ? (
        <>
          <Notice tone="danger" title="読み込めませんでした">
            電波の良いところで、もう一度お試しください。
          </Notice>
          <Button variant="secondary" onPress={() => void reload()}>
            読み込み直す
          </Button>
        </>
      ) : null}
      {result?.status === "missing" ? (
        <Notice tone="warn" title="アカウントの準備ができていません">
          少し時間をおいてから、もう一度お試しください。
        </Notice>
      ) : null}
      {result?.status === "ready" ? (
        <SettingsView
          data={result.data}
          onUpdate={(body) => api.updateSettings(body)}
          onOpenPage={(page) => void openWebPage(config.webUrl, page)}
          onOpenProfile={(target) => {
            if (target === "photos") {
              router.push({ pathname: "/onboarding/profile", params: { step: "photos" } });
            } else {
              router.push(PROFILE_SCREENS[target]);
            }
          }}
          onSignOut={() => void signOut()}
          onSignOutEverywhere={() => signOutEverywhere(supabase)}
          onDelete={deleteAccount}
          onRecordChoice={async (choice) => {
            await api.recordWithdrawalChoice({ choice });
          }}
          onChangeEmail={async (email) => {
            const recent = await supabase.rpc("has_recent_login");
            if (recent.data === false) return "relogin";
            const { error } = await supabase.auth.updateUser({ email });
            if (error) throw new Error(emailChangeErrorText(error));
            return "sent";
          }}
          onRegisterEmail={() => router.push("/onboarding/email")}
          onManageSubscription={manageSubscription ? () => void manageSubscription() : null}
          onOpenBlocks={() => router.push("/blocks")}
          onOpenPromise={() => router.push("/ai-promise")}
          onOpenAcquaintances={() => router.push("/acquaintances")}
          location={{
            // 説明に同意したあとに、はじめて端末の許可を求める（設計判断 118）
            start: async () =>
              api.updateLocation({ cell: await readApproximateCell({ ask: true }), agreed: true }),
            refresh: async () =>
              api.updateLocation({ cell: await readApproximateCell({ ask: true }) }),
            choose: (maxDistanceKm) => api.setLocationCondition({ maxDistanceKm }),
            stop: () => api.stopLocation(),
            isDenied: async () => (await locationPermission()) === "denied",
            openSettings: () => void Linking.openSettings(),
          }}
        />
      ) : null}
      {/* 試験用のアプリで、最新の中身（届いた更新）で動いているかを確かめられるように（設計判断 200） */}
      <Muted>{appVersionLabel()}</Muted>
    </Screen>
  );
}

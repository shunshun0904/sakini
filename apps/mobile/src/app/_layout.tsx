import { Stack, useRouter, useSegments, type Href } from "expo-router";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useRef } from "react";
import { ConfigError } from "@/components/config-error";
import { UpdateRequired } from "@/components/update-required";
import { FONT_FILES, disableCustomFonts } from "@/fonts";
import { useActivityHeartbeat } from "@/lib/activity";
import { AnalyticsContext, useScreenTracking } from "@/lib/analytics";
import { useUpdateCheck } from "@/lib/app-version";
import { deviceReport } from "@/lib/device-report";
import { readConfig } from "@/lib/env";
import { startAnalytics } from "@/lib/firebase-analytics";
import {
  notificationPath,
  showNotificationsInForeground,
  useLastNotificationResponse,
} from "@/lib/push";
import { initSentry, withErrorMonitoring } from "@/lib/sentry";
import { AppProvider, createServices, useServices, useSession } from "@/lib/services";
import { useColors } from "@/theme";

// エラー監視（設計判断 93）は、ほかより先に始める（設定の読み込みのエラーも送れるように）
initSentry();

// 利用状況の計測（Google アナリティクス for Firebase。設計判断 134）。Firebase の設定ファイルを入れたビルドで、
// 開発用でないときだけ集める（それ以外は null で、何も送らない）
const analytics = startAnalytics();

// 保存してあるログインの状態を読み終えるまで、起動の画面を出しておく
void SplashScreen.preventAutoHideAsync();

// アプリを開いている間に届いたプッシュ通知も、画面の上に出す（設計判断 102）
showNotificationsInForeground();

const configResult = readConfig();
const services = configResult.ok ? createServices(configResult.config) : null;

export default withErrorMonitoring(RootLayout);

function RootLayout() {
  // 書体（設計判断 155）を読み終えるまで、起動の画面を出しておく。読めなかったときは端末の書体で続ける
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  if (fontError) disableCustomFonts();
  if (!fontsLoaded && !fontError) return null;
  if (!services) {
    return (
      <>
        <HideSplash />
        <ConfigError problems={configResult.ok ? [] : configResult.problems} />
      </>
    );
  }
  return (
    <AppProvider services={services}>
      {/* 質問票の何問目を開いたかも送れるよう、画面に計測の client を渡す（設計判断 136） */}
      <AnalyticsContext.Provider value={analytics}>
        {/* 上の時刻などの色は、端末の明暗に合わせる（設計判断 116） */}
        <StatusBar style="auto" />
        <RootBackground />
        <RootStack />
      </AnalyticsContext.Provider>
    </AppProvider>
  );
}

/**
 * ログインしていればホーム・設定・お相手・メッセージ・登録の手続き、していなければログインの画面だけを開ける（Stack.Protected）。
 * ログインやログアウトでセッションが変わると、開ける画面へ自動で移る。
 * アプリが運営の決めた最低バージョンより古いときは、どの画面も出さずにアップデートをお願いする。
 */
function RootStack() {
  const colors = useColors();
  const { supabase, api } = useServices();
  const update = useUpdateCheck(supabase);
  const { session, loading } = useSession();
  const signedIn = session !== null;
  // 開いた画面の名前（番号を入れない決まった名前）を送る（設計判断 134）
  useScreenTracking(analytics, useSegments());
  // 開いたことを記録する（しばらく開いていない人は、毎晩の新しいAIマッチングの相手にしないため。設計判断 124・197）
  useActivityHeartbeat(supabase, signedIn);
  // ログインしている間は、起動のたびに端末の識別子を送る（不正な複数アカウントの検出。設計判断 100）
  useEffect(() => {
    if (!signedIn) return;
    const report = deviceReport();
    if (report) api.reportDevice(report).catch(() => undefined);
  }, [signedIn, api]);
  // プッシュ通知を開いたら、その画面（お相手・メッセージ）へ移る。決まった形の行き先だけ（設計判断 102）
  const router = useRouter();
  const lastResponse = useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!signedIn || !lastResponse) return;
    const id = lastResponse.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const path = notificationPath(lastResponse.notification.request.content.data);
    if (path) router.push(path as Href);
  }, [signedIn, lastResponse, router]);
  if (loading) return null;
  // 運営が決めた最低バージョンより古いアプリでは、アップデートのお願いだけを出す（設計判断 78）
  if (update.required) {
    return (
      <>
        <HideSplash />
        <UpdateRequired current={update.current} minimum={update.minimum} />
      </>
    );
  }
  return (
    <>
      <HideSplash />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}
      >
        <Stack.Protected guard={signedIn}>
          {/* ホーム・お相手・メッセージ・設定は下のタブ（app/(tabs)/_layout.tsx） */}
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="proposals/[id]" />
          <Stack.Screen name="messages/[matchId]" />
          <Stack.Screen name="feedback" />
          <Stack.Screen name="blocks" />
          <Stack.Screen name="acquaintances" />
          <Stack.Screen name="ai-promise" />
          <Stack.Screen name="onboarding/email" />
          <Stack.Screen name="onboarding/consent" />
          <Stack.Screen name="onboarding/area" />
          <Stack.Screen name="onboarding/age" />
          <Stack.Screen name="onboarding/profile" />
          <Stack.Screen name="onboarding/agent" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" />
          <Stack.Screen name="verify" />
          <Stack.Screen name="review-login" />
          {/* マッチングまでの流れ（ログインの画面から開く。設計判断 221） */}
          <Stack.Screen name="how-it-works" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

/**
 * 画面の切り替えのすき間に見える、いちばん後ろの色を、端末の明暗に合わせる
 * （ダークモードで、切り替えのたびに白く光らないように）
 */
function RootBackground() {
  const colors = useColors();
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.canvas);
  }, [colors.canvas]);
  return null;
}

function HideSplash() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return null;
}

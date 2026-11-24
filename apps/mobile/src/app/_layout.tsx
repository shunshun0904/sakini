import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { ConfigError } from "@/components/config-error";
import { readConfig } from "@/lib/env";
import { AppProvider, createServices, useSession } from "@/lib/services";
import { colors } from "@/theme";

// 保存してあるログインの状態を読み終えるまで、起動の画面を出しておく
void SplashScreen.preventAutoHideAsync();

const configResult = readConfig();
const services = configResult.ok ? createServices(configResult.config) : null;

export default function RootLayout() {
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
      <StatusBar style="dark" />
      <RootStack />
    </AppProvider>
  );
}

/**
 * ログインしていればホーム・設定・お相手・メッセージ・登録の手続き、していなければログインの画面だけを開ける（Stack.Protected）。
 * ログインやログアウトでセッションが変わると、開ける画面へ自動で移る。
 */
function RootStack() {
  const { session, loading } = useSession();
  if (loading) return null;
  const signedIn = session !== null;
  return (
    <>
      <HideSplash />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}
      >
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="index" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="proposals" />
          <Stack.Screen name="proposals/[id]" />
          <Stack.Screen name="messages" />
          <Stack.Screen name="messages/[matchId]" />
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
        </Stack.Protected>
      </Stack>
    </>
  );
}

function HideSplash() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return null;
}

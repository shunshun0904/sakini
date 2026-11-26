import { Tabs } from "expo-router/tabs";
import { useEffect } from "react";
import { InsideTabs, TabBar } from "@/components/tab-bar";
import { setTabState } from "@/lib/tab-state";
import { useColors } from "@/theme";

/**
 * 下のタブ（ホーム・さがす・お相手・メッセージ・設定。設計判断 117・122）。
 * お相手のプロフィールとメッセージのやり取りは、タブの上に重ねて開く（タブを出さない）
 */
export default function TabsLayout() {
  const colors = useColors();
  // ログアウトでタブを閉じたら、次にログインする人のために、タブの状態を最初に戻す
  useEffect(() => () => setTabState({ visible: false, unread: 0 }), []);
  return (
    <InsideTabs.Provider value={true}>
      <Tabs
        tabBar={(props) => <TabBar {...props} />}
        screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.canvas } }}
      >
        <Tabs.Screen name="index" options={{ title: "ホーム" }} />
        <Tabs.Screen name="discover" options={{ title: "さがす" }} />
        <Tabs.Screen name="proposals" options={{ title: "お相手" }} />
        <Tabs.Screen name="messages" options={{ title: "メッセージ" }} />
        <Tabs.Screen name="settings" options={{ title: "設定" }} />
      </Tabs>
    </InsideTabs.Provider>
  );
}

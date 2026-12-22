import type { DiscoverBonusResponse } from "@sakini/shared";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { HomeView } from "@/components/home-view";
import { LoginBonusNotice } from "@/components/login-bonus";
import { PhaseFrame } from "@/components/phase-badge";
import { LoadingShape } from "@/components/loading-shape";
import { Brand, Button, Notice, Screen } from "@/components/ui";
import type { AppApi } from "@/lib/api";
import { loadHome, type HomeData } from "@/lib/home";
import type { OnboardingUser } from "@/lib/onboarding";
import { saveAnswer } from "@/lib/save-answer";
import { refreshLocationIfDue } from "@/lib/location";
import { registerForPush } from "@/lib/push";
import { setTabState } from "@/lib/tab-state";
import { useServices, useSession } from "@/lib/services";
import { signOutHere } from "@/lib/sign-out";
import type { AppSupabase } from "@/lib/supabase";
import { currentTermsVersion } from "@/lib/terms-version";
import { openWebPage } from "@/lib/web";

type Result = { status: "ready"; data: HomeData } | { status: "missing" } | { status: "error" };

async function fetchHome(
  supabase: AppSupabase,
  api: AppApi,
  user: OnboardingUser,
): Promise<Result> {
  try {
    // 同意済みかは、サーバーのいまの規約の版で判定する（設計判断 175）
    const data = await loadHome(supabase, user, { termsVersion: currentTermsVersion(api) });
    return data ? { status: "ready", data } : { status: "missing" };
  } catch {
    return { status: "error" };
  }
}

/** ホーム：いまの状態と次にやること。下に引っぱると読み込み直す。設定や登録の手続きから戻ったときも読み直す */
export default function HomeScreen() {
  const router = useRouter();
  const { supabase, config, api } = useServices();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  // メールアドレスのない人には、登録を案内する（設計判断 211。登録してログインの状態を新しくしたら読み直す）
  const email = session?.user.email ?? null;
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const pushAsked = useRef(false);
  // その日に初めて開くと、さがすで選べる人数が1人分たまる（設計判断 123。たまったときだけ知らせる）
  const [bonus, setBonus] = useState<DiscoverBonusResponse | null>(null);

  // 登録の手続きが済んだら、プッシュ通知の宛先を登録する（はじめてのときは許可を聞く。設計判断 102）
  const registered = result?.status === "ready" && result.data.step.kind === "home";
  // 下のタブは、登録の手続きが済んだ人にだけ出す。メッセージのタブに未読の数を出す（設計判断 117）
  const unread = result?.status === "ready" ? (result.data.summary?.unread ?? 0) : 0;
  // 事前登録・β版なら、右上の帯と最初に1回だけのお知らせを出す（設計判断 140）
  const phase = result?.status === "ready" ? result.data.phase : null;
  useEffect(() => {
    if (result?.status !== "ready") return;
    setTabState({ visible: registered, unread });
  }, [result?.status, registered, unread]);
  useEffect(() => {
    if (!registered || pushAsked.current) return;
    pushAsked.current = true;
    void registerForPush(api);
    // 位置情報を使っていれば、12時間より古い場所を新しくする（許可が出ているときだけ。設計判断 118）
    void refreshLocationIfDue(api);
  }, [registered, api]);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let active = true;
      void fetchHome(supabase, api, { id: userId, email }).then((next) => {
        if (active) setResult(next);
      });
      return () => {
        active = false;
      };
    }, [supabase, api, userId, email]),
  );

  // 登録の手続きが済んだ人がホームを開いたら、ログインボーナスを受け取る（付くかは DB が決める）
  useFocusEffect(
    useCallback(() => {
      if (!registered) return;
      api.discover
        .claimBonus()
        .then((next) => {
          if (next.granted) setBonus(next);
        })
        .catch(() => {
          // 受け取れなかったときは、次に開いたときにまた試す
        });
    }, [registered, api]),
  );

  async function refresh() {
    if (!userId) return;
    setRefreshing(true);
    setResult(await fetchHome(supabase, api, { id: userId, email }));
    setRefreshing(false);
  }

  async function signOut() {
    await signOutHere(supabase, api);
  }

  return (
    <PhaseFrame phase={phase}>
      <Screen refreshing={refreshing} onRefresh={() => void refresh()}>
        <Brand />
        {bonus ? (
          <LoginBonusNotice
            result={bonus}
            onOpenDiscover={() => {
              setBonus(null);
              router.push("/discover");
            }}
          />
        ) : null}
        {result === null ? <LoadingShape kind="home" /> : null}
        {result?.status === "error" ? (
          <>
            <Notice tone="danger" title="読み込めませんでした">
              電波の良いところで、もう一度お試しください。
            </Notice>
            <Button variant="secondary" onPress={() => void refresh()}>
              読み込み直す
            </Button>
          </>
        ) : null}
        {result?.status === "missing" ? (
          <>
            <Notice tone="warn" title="アカウントの準備ができていません">
              少し時間をおいてから、もう一度ログインしてください。
            </Notice>
            <Button variant="text" onPress={() => void signOut()}>
              ログアウト
            </Button>
          </>
        ) : null}
        {result?.status === "ready" ? (
          <HomeView
            data={result.data}
            onOpenPage={(page) => void openWebPage(config.webUrl, page)}
            onOpenProposals={() => router.push("/proposals")}
            onOpenMessages={() => router.push("/messages")}
            onOpenSettings={() => router.push("/settings")}
            onContinue={(screen) => router.push(screen)}
            onReviewQuestionnaire={(step) =>
              router.push({ pathname: "/onboarding/profile", params: { step } })
            }
            onOpenFeedback={() => router.push("/feedback")}
            onOpenAgent={() => router.push("/onboarding/agent")}
            onSaveAnswer={(id, value) => saveAnswer(api, id, value)}
            onSignOut={() => void signOut()}
          />
        ) : null}
      </Screen>
    </PhaseFrame>
  );
}

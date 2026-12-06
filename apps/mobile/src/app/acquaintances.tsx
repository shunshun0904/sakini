import { ACQUAINTANCE_TEXT, type AcquaintanceItem } from "@sakini/shared";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import { AcquaintanceView } from "@/components/acquaintance-view";
import { BackLink, Button, Notice, Screen, Title } from "@/components/ui";
import type { AppApi } from "@/lib/api";
import { useServices } from "@/lib/services";
import { useColors } from "@/theme";

type Result =
  | { status: "ready"; items: AcquaintanceItem[]; max: number; loadedAt: number }
  | { status: "error" };

async function fetchList(api: AppApi): Promise<Result> {
  try {
    const { items, max } = await api.acquaintances.list();
    return { status: "ready", items, max, loadedAt: Date.now() };
  } catch {
    return { status: "error" };
  }
}

/**
 * 知り合いを避ける（Web の /settings/acquaintances と同じ。設計判断 207）。設定から開く。
 * 会社・団体と学校の名前を登録し、同じ名前を登録した人とお相手にならないようにする。登録した名前を消す
 */
export default function AcquaintancesScreen() {
  const colors = useColors();
  const router = useRouter();
  const { api } = useServices();
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => fetchList(api), [api]);

  useEffect(() => {
    let active = true;
    void load().then((next) => {
      if (active) setResult(next);
    });
    return () => {
      active = false;
    };
  }, [load]);

  async function refresh() {
    setRefreshing(true);
    setResult(await load());
    setRefreshing(false);
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace("/settings");
  }

  return (
    <Screen refreshing={refreshing} onRefresh={() => void refresh()}>
      <BackLink label="設定" onPress={back} />
      <Title title={ACQUAINTANCE_TEXT.title} />
      {result === null ? <ActivityIndicator color={colors.brand} /> : null}
      {result?.status === "error" ? (
        <>
          <Notice tone="danger">{ACQUAINTANCE_TEXT.loadFailed}</Notice>
          <Button variant="secondary" onPress={() => void refresh()}>
            読み込み直す
          </Button>
        </>
      ) : null}
      {result?.status === "ready" ? (
        <AcquaintanceView
          // 読み直したら、一覧の表示（消した登録など）と入力欄を作り直す
          key={result.loadedAt}
          items={result.items}
          max={result.max}
          onAdd={async (body) => (await api.acquaintances.add(body)).item}
          onRemove={async (item) => {
            await api.acquaintances.remove(item.id);
          }}
        />
      ) : null}
    </Screen>
  );
}

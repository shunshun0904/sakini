import { BLOCK_LIST_TEXT, type BlockListItem } from "@sakini/shared";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import { BlockListView } from "@/components/block-list-view";
import { BackLink, Button, Notice, Screen, Title } from "@/components/ui";
import type { AppApi } from "@/lib/api";
import { useServices } from "@/lib/services";
import { useColors } from "@/theme";

type Result =
  | { status: "ready"; blocks: BlockListItem[]; hides: BlockListItem[]; loadedAt: number }
  | { status: "error" };

async function fetchLists(api: AppApi): Promise<Result> {
  try {
    const [blocks, hides] = await Promise.all([api.blocks(), api.discover.hidden()]);
    return { status: "ready", blocks: blocks.items, hides: hides.items, loadedAt: Date.now() };
  } catch {
    return { status: "error" };
  }
}

/**
 * ブロック・非表示にした人（Web の /settings/blocks と同じ。設計判断 182）。設定から開く。
 * ブロックの解除と、さがすで非表示にした人を表示に戻す・ブロックに替える
 */
export default function BlocksScreen() {
  const colors = useColors();
  const router = useRouter();
  const { api } = useServices();
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => fetchLists(api), [api]);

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
      <Title title={BLOCK_LIST_TEXT.title} />
      {result === null ? <ActivityIndicator color={colors.brand} /> : null}
      {result?.status === "error" ? (
        <>
          <Notice tone="danger">{BLOCK_LIST_TEXT.loadFailed}</Notice>
          <Button variant="secondary" onPress={() => void refresh()}>
            読み込み直す
          </Button>
        </>
      ) : null}
      {result?.status === "ready" ? (
        <BlockListView
          // 読み直したら、一覧の表示（解除した人など）を作り直す
          key={result.loadedAt}
          blocks={result.blocks}
          hides={result.hides}
          onUnblock={async (item) => {
            await api.unblock(item.userId);
          }}
          onUnhide={async (item) => {
            await api.discover.unhide(item.userId);
          }}
          onBlock={async (item) => {
            await api.block({ blockedId: item.userId });
          }}
        />
      ) : null}
    </Screen>
  );
}

import { ApiError } from "@sakini/api-client";
import {
  DISCOVER_TEXT,
  type DiscoverBonusResponse,
  type DiscoverItem,
  type DiscoverQuery,
  type DiscoverResponse,
  type PickItem,
} from "@sakini/shared";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator } from "react-native";
import { DiscoverView } from "@/components/discover-view";
import { Button, Notice, Screen, Title } from "@/components/ui";
import type { AppApi } from "@/lib/api";
import { markPicked, mergeDiscoverPage } from "@/lib/discover";
import { useServices } from "@/lib/services";
import { useColors } from "@/theme";

type Loaded = {
  status: "ready";
  data: DiscoverResponse;
  picks: PickItem[];
  /** 開いたときにログインボーナスがたまったら、その結果（設計判断 123） */
  bonus: DiscoverBonusResponse | null;
};
type Result = Loaded | { status: "error" };

async function fetchDiscover(api: AppApi, query: DiscoverQuery): Promise<Result> {
  try {
    // その日に初めて開いたときは、ログインボーナスがたまる。たまった数が一覧に出るよう、先に受け取る
    // （受け取れなくても一覧は出す）
    const bonus = await api.discover.claimBonus().catch(() => null);
    const [data, picks] = await Promise.all([api.discover.list(query), api.discover.picks()]);
    return { status: "ready", data, picks: picks.items, bonus: bonus?.granted ? bonus : null };
  } catch {
    return { status: "error" };
  }
}

function loadErrorText(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "読み込めませんでした。電波の良いところで、もう一度お試しください。";
}

/**
 * さがす（設計判断 122。Web の /discover と同じ）：毎晩のバッチが選んだ、互いの条件に合う人の一覧。
 * 選んだお相手とは、次の夜から、あなたのAIが話し始める（AIマッチング。数日かけて話す。設計判断 197。
 * 1日に選べる人数まで。選ばれた人には知らせない）。
 * カードから非表示・通報・ブロックができる（設計判断 182。非表示にした人とブロックした人は、読み直すと一覧から消える）。
 * タブを開くたびに、いまの絞り込みで読み直す（設定で「さがすに出る」を変えて戻ったときなど）
 */
export default function DiscoverScreen() {
  const colors = useColors();
  const router = useRouter();
  const { api } = useServices();
  const [result, setResult] = useState<Result | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // いまの絞り込み。開き直したときも同じ絞り込みで読む（ページは最初から）
  const [query, setQuery] = useState<DiscoverQuery>({});
  const queryRef = useRef<DiscoverQuery>({});

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void fetchDiscover(api, queryRef.current).then((next) => {
        if (active) setResult(next);
      });
      return () => {
        active = false;
      };
    }, [api]),
  );

  async function refresh() {
    setRefreshing(true);
    setError(null);
    setResult(await fetchDiscover(api, queryRef.current));
    setRefreshing(false);
  }

  /** 絞り込む（append=false）・もっと見る（append=true） */
  async function load(next: DiscoverQuery, append: boolean) {
    setLoading(true);
    setError(null);
    try {
      const data = await api.discover.list(next);
      setResult((current) =>
        current?.status === "ready"
          ? { ...current, data: mergeDiscoverPage(current.data, data, append) }
          : current,
      );
      const { page: _page, ...filters } = next;
      queryRef.current = filters;
      setQuery(filters);
    } catch (e) {
      setError(loadErrorText(e));
    } finally {
      setLoading(false);
    }
  }

  async function pick(item: DiscoverItem) {
    const { picksLeft, bonusPicks } = await api.discover.pick({ targetId: item.userId });
    setResult((current) =>
      current?.status === "ready"
        ? { ...current, data: markPicked(current.data, item.userId, picksLeft, bonusPicks) }
        : current,
    );
    // 選んだお相手の一覧を読み直す（読めなければ、次に開いたときに読み直す）
    void api.discover
      .picks()
      .then(({ items }) =>
        setResult((current) =>
          current?.status === "ready" ? { ...current, picks: items } : current,
        ),
      )
      .catch(() => {});
  }

  return (
    <Screen refreshing={refreshing} onRefresh={() => void refresh()}>
      <Title title={DISCOVER_TEXT.title} lead={DISCOVER_TEXT.lead} />
      {result === null ? <ActivityIndicator color={colors.brand} /> : null}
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
      {result?.status === "ready" ? (
        <DiscoverView
          data={result.data}
          picks={result.picks}
          query={query}
          loading={loading}
          error={error}
          bonusGranted={result.bonus}
          onApply={(next) => void load({ ...next, page: 0 }, false)}
          onMore={() => void load({ ...query, page: result.data.nextPage ?? 0 }, true)}
          onPick={pick}
          onHide={async (item) => {
            await api.discover.hide({ userId: item.userId });
          }}
          onUnhide={async (item) => {
            await api.discover.unhide(item.userId);
          }}
          onReport={async (item, input) => {
            await api.report({ reportedId: item.userId, ...input });
          }}
          onBlock={async (item) => {
            await api.block({ blockedId: item.userId });
          }}
          onOpenSettings={() => router.push("/settings")}
          onOpenProposal={(id) => router.push({ pathname: "/proposals/[id]", params: { id } })}
        />
      ) : null}
    </Screen>
  );
}

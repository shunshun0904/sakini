"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  BLOCK_LIST_TEXT,
  DISCOVER_AGE_CHOICES,
  DISCOVER_TEXT,
  PATHS,
  PREFECTURES,
  appendDiscoverItems,
  isPrefectureCode,
  type DiscoverItem,
  type DiscoverQuery,
  type DiscoverResponse,
  type PickItem,
} from "@sakini/shared";
import { PhotoPlaceholder } from "@/components/avatar";
import { SparkleIcon } from "@/components/icons";
import { LoginBonus } from "@/components/login-bonus";
import { SafetyActions } from "@/components/safety-actions";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { api } from "@/lib/api-client";

function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "読み込めませんでした。もう一度お試しください。";
}

/**
 * ぼかした写真（数十ピクセルの写し）。画面ではさらにぼかして広げる（ふちが見えないよう少し大きく）。
 * 名前を横に出すので、代替テキストは空にする
 */
function BlurredPhoto({ src, name }: { src: string | null; name: string }) {
  return (
    <div
      className={`relative w-full overflow-hidden rounded-t-[inherit] bg-line ${src ? "aspect-[4/5]" : "aspect-[4/3]"}`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          aria-hidden="true"
          className="h-full w-full scale-110 object-cover blur-md"
        />
      ) : (
        <PhotoPlaceholder name={name} className="h-full w-full pb-10" />
      )}
    </div>
  );
}

/** カードの状態：shown 一覧に出ている／hidden 非表示にした（元に戻せる）／blocked ブロックした（設計判断 182） */
type CardStatus = "shown" | "hidden" | "blocked";

function DiscoverCard({
  item,
  canPick,
  onPicked,
}: {
  item: DiscoverItem;
  canPick: boolean;
  onPicked: (picksLeft: number, bonusPicks: number) => void;
}) {
  const name = item.displayName ?? "お相手";
  const [status, setStatus] = useState<CardStatus>("shown");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [hidePending, setHidePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** 非表示にする・元に戻す（確かめずにすぐ行い、元に戻せるようにする） */
  async function setHidden(hidden: boolean) {
    setHidePending(true);
    setError(null);
    try {
      if (hidden) await api.discover.hide({ userId: item.userId });
      else await api.discover.unhide(item.userId);
      setStatus(hidden ? "hidden" : "shown");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : BLOCK_LIST_TEXT.actionFailed);
    } finally {
      setHidePending(false);
    }
  }

  if (status !== "shown") {
    return (
      <article
        className="glass space-y-3 rounded-[var(--radius-card)] p-5 text-sm"
        aria-label={name}
      >
        <p role="status">
          {status === "hidden" ? DISCOVER_TEXT.hidden(name) : DISCOVER_TEXT.blocked(name)}
        </p>
        {status === "hidden" ? (
          <Button
            type="button"
            variant="secondary"
            loading={hidePending}
            onClick={() => setHidden(false)}
          >
            {DISCOVER_TEXT.undoHide}
          </Button>
        ) : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </article>
    );
  }

  async function pick() {
    setPending(true);
    setError(null);
    try {
      const result = await api.discover.pick({ targetId: item.userId });
      setConfirming(false);
      onPicked(result.picksLeft, result.bonusPicks);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="glass overflow-hidden rounded-[var(--radius-card)]" aria-label={name}>
      <div className="relative">
        <BlurredPhoto src={item.photo} name={name} />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-scrim/75 to-transparent px-4 pb-3 pt-10 text-white">
          <p className="text-xl font-extrabold leading-tight">
            {name}
            {item.age !== null ? (
              <span className="ml-2 text-base font-bold">{item.age}歳</span>
            ) : null}
          </p>
          {item.prefecture ? <p className="text-sm opacity-90">{item.prefecture}</p> : null}
        </div>
      </div>
      <div className="space-y-3 p-4">
        {item.intro ? <p className="line-clamp-3 text-sm leading-relaxed">{item.intro}</p> : null}
        {item.interests.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="趣味">
            {item.interests.slice(0, 5).map((label) => (
              <li
                key={label}
                className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-bold text-brand-strong"
              >
                {label}
              </li>
            ))}
          </ul>
        ) : null}
        {item.priorities.length > 0 || item.marriageIntent ? (
          <dl className="space-y-0.5 text-xs text-muted">
            {item.priorities.length > 0 ? (
              <div className="flex gap-2">
                <dt>大切にしていること</dt>
                <dd className="text-ink">{item.priorities.join("・")}</dd>
              </div>
            ) : null}
            {item.marriageIntent ? (
              <div className="flex gap-2">
                <dt>結婚</dt>
                <dd className="text-ink">{item.marriageIntent}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {item.picked ? (
          <p className="flex items-center justify-center gap-1 rounded-full bg-brand-soft py-3 text-sm font-bold text-brand-strong">
            <SparkleIcon width={14} height={14} />
            {DISCOVER_TEXT.picked}
          </p>
        ) : confirming ? (
          <div className="space-y-3 rounded-2xl border border-line p-4">
            <p className="text-sm">{DISCOVER_TEXT.confirm(name)}</p>
            <Button type="button" loading={pending} onClick={pick}>
              {DISCOVER_TEXT.confirmSubmit}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
              {DISCOVER_TEXT.cancel}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="secondary"
            disabled={!canPick}
            onClick={() => setConfirming(true)}
          >
            {DISCOVER_TEXT.pick}
          </Button>
        )}
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <div className="border-t border-line pt-3">
          <SafetyActions
            counterpartId={item.userId}
            counterpartName={name}
            context="discover"
            onDone={({ blocked }) => {
              if (blocked) setStatus("blocked");
            }}
            leading={
              <button
                type="button"
                className="text-muted underline disabled:opacity-50"
                disabled={hidePending}
                onClick={() => setHidden(true)}
              >
                {DISCOVER_TEXT.hide}
              </button>
            }
          />
        </div>
      </div>
    </article>
  );
}

function Filters({
  initial,
  disabled,
  onApply,
}: {
  initial: DiscoverQuery;
  disabled: boolean;
  onApply: (query: DiscoverQuery) => void;
}) {
  const [minAge, setMinAge] = useState(initial.minAge?.toString() ?? "");
  const [maxAge, setMaxAge] = useState(initial.maxAge?.toString() ?? "");
  const [prefecture, setPrefecture] = useState(initial.prefecture ?? "");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onApply({
      ...(minAge ? { minAge: Number(minAge) } : {}),
      ...(maxAge ? { maxAge: Number(maxAge) } : {}),
      ...(isPrefectureCode(prefecture) ? { prefecture } : {}),
    });
  }

  const select = "min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm";
  return (
    // 読み込みが終わる前に送られても、絞り込みを URL に出さない（設計判断 115）
    <form
      method="post"
      onSubmit={submit}
      className="glass space-y-3 rounded-[var(--radius-card)] p-4"
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-muted">
          <span>年齢（下）</span>
          <select className={select} value={minAge} onChange={(e) => setMinAge(e.target.value)}>
            <option value="">{DISCOVER_TEXT.anyAge}</option>
            {DISCOVER_AGE_CHOICES.map((age) => (
              <option key={age} value={age}>
                {age}歳から
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted">
          <span>年齢（上）</span>
          <select className={select} value={maxAge} onChange={(e) => setMaxAge(e.target.value)}>
            <option value="">{DISCOVER_TEXT.anyAge}</option>
            {DISCOVER_AGE_CHOICES.map((age) => (
              <option key={age} value={age}>
                {age}歳まで
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-xs text-muted">
        <span>居住地</span>
        <select
          className={select}
          value={prefecture}
          onChange={(e) => setPrefecture(e.target.value)}
        >
          <option value="">{DISCOVER_TEXT.anyPrefecture}</option>
          {PREFECTURES.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="secondary" loading={disabled}>
        {DISCOVER_TEXT.filter}
      </Button>
    </form>
  );
}

function PickList({ picks }: { picks: PickItem[] }) {
  return (
    <section className="space-y-3" aria-labelledby="picks-title">
      <h2 id="picks-title" className="text-lg font-bold">
        {DISCOVER_TEXT.picksTitle}
      </h2>
      {picks.length === 0 ? (
        <p className="text-sm text-muted">{DISCOVER_TEXT.picksEmpty}</p>
      ) : (
        <ul className="glass divide-y divide-line rounded-[var(--radius-card)]">
          {picks.map((pick) => {
            const name = pick.displayName ?? "お相手";
            return (
              <li key={pick.id} className="flex items-center gap-3 px-4 py-3">
                <span className="size-12 shrink-0 overflow-hidden rounded-full bg-line">
                  {pick.photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pick.photo}
                      alt=""
                      aria-hidden="true"
                      className="h-full w-full scale-125 object-cover blur-sm"
                    />
                  ) : (
                    <PhotoPlaceholder name={name} className="h-full w-full text-xl" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">
                    {name}
                    {pick.age !== null ? <span className="ml-1 text-sm">{pick.age}歳</span> : null}
                  </span>
                  {pick.proposalId ? (
                    <Link
                      href={`${PATHS.proposals}/${pick.proposalId}`}
                      className="text-sm font-bold text-brand-strong underline"
                    >
                      {DISCOVER_TEXT.matched}
                    </Link>
                  ) : (
                    <span className="block text-sm text-muted">
                      {DISCOVER_TEXT.pickStatus[pick.status]}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function DiscoverView({
  initial,
  initialPicks,
}: {
  initial: DiscoverResponse;
  initialPicks: PickItem[];
}) {
  const [data, setData] = useState(initial);
  const [query, setQuery] = useState<DiscoverQuery>({});
  const [picks, setPicks] = useState(initialPicks);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(next: DiscoverQuery, append: boolean) {
    setLoading(true);
    setError(null);
    try {
      const result = await api.discover.list(next);
      setData((current) =>
        append ? { ...result, items: appendDiscoverItems(current.items, result.items) } : result,
      );
      setQuery(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  async function picked(userId: string, picksLeft: number, bonusPicks: number) {
    setData((current) => ({
      ...current,
      picksLeft,
      bonusPicks,
      items: current.items.map((item) =>
        item.userId === userId ? { ...item, picked: true } : item,
      ),
    }));
    try {
      setPicks((await api.discover.picks()).items);
    } catch {
      // 選んだお相手の一覧は、次に開いたときに読み直す
    }
  }

  // その日に初めて開くと、ログインボーナスがたまる（設計判断 123）。たまった数を、この画面の数にも写す。
  // どちらの出し分けでも同じ位置に置く（出し分けが変わっても、知らせを消さない）
  const bonus = (
    <LoginBonus
      onClaimed={(result) =>
        setData((current) => ({
          ...current,
          bonusPicks: result.bonusPicks,
          maxBonusPicks: result.maxBonusPicks,
        }))
      }
    />
  );

  if (data.state !== "ready") {
    const linkToSettings = data.state === "not_listed" || data.state === "paused";
    return (
      <div className="space-y-6">
        {bonus}
        <div className="glass space-y-4 rounded-[var(--radius-card)] p-6 text-center">
          <p className="text-sm">{DISCOVER_TEXT.states[data.state]}</p>
          {linkToSettings ? (
            <ButtonLink href={PATHS.settings} variant="secondary">
              設定を開く
            </ButtonLink>
          ) : null}
        </div>
        {picks.length > 0 ? <PickList picks={picks} /> : null}
      </div>
    );
  }

  // 今日の人数を使い切ったら、ログインボーナスで選べる（設計判断 123）
  const canPick = data.picksLeft + data.bonusPicks > 0;
  return (
    <div className="space-y-6">
      {bonus}
      <div className="space-y-1" aria-live="polite">
        <p className="font-bold">
          {data.picksLeft > 0
            ? DISCOVER_TEXT.picksLeft(data.picksLeft, data.dailyPicks)
            : data.bonusPicks > 0
              ? DISCOVER_TEXT.bonusOnly(data.bonusPicks)
              : DISCOVER_TEXT.noPicksLeft}
        </p>
        {data.maxBonusPicks > 0 ? (
          <p className="text-xs text-muted">
            {data.bonusPicks > 0
              ? DISCOVER_TEXT.bonusLeft(data.bonusPicks, data.maxBonusPicks)
              : DISCOVER_TEXT.bonusNote(data.maxBonusPicks)}
          </p>
        ) : null}
        <p className="text-xs text-muted">{DISCOVER_TEXT.photoNote}</p>
      </div>

      <Filters
        initial={query}
        disabled={loading}
        onApply={(next) => load({ ...next, page: 0 }, false)}
      />
      {error ? <Alert tone="danger">{error}</Alert> : null}

      {data.items.length === 0 ? (
        <p className="glass rounded-[var(--radius-card)] p-6 text-center text-sm text-muted">
          {DISCOVER_TEXT.empty}
        </p>
      ) : (
        <ul className="space-y-5">
          {data.items.map((item, i) => (
            <li
              key={item.userId}
              className="animate-rise"
              style={{ animationDelay: `${Math.min(i % 20, 5) * 90}ms` }}
            >
              <DiscoverCard
                item={item}
                canPick={canPick}
                onPicked={(left, bonus) => picked(item.userId, left, bonus)}
              />
            </li>
          ))}
        </ul>
      )}

      {data.nextPage !== null ? (
        <Button
          type="button"
          variant="secondary"
          loading={loading}
          onClick={() => load({ ...query, page: data.nextPage ?? 0 }, true)}
        >
          {DISCOVER_TEXT.more}
        </Button>
      ) : null}

      <PickList picks={picks} />
    </div>
  );
}

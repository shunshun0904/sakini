"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  CHAT_EVENTS,
  CHAT_PAGE_SIZE,
  CHAT_TEXT,
  MEMBERSHIP_LONG_PLANS_NOTE,
  MESSAGE_MAX_LENGTH,
  PATHS,
  applyChatIdea,
  chatCatchUpSince,
  chatEventMessageId,
  chatRows,
  chatTopic,
  chatTopicSuggestion,
  createChatOutbox,
  firstMessageIdeas,
  mergeChatMessages,
  messageCautionNote,
  messageSendErrorText,
  replaceChatMessage,
  type OutgoingMessage,
} from "@sakini/shared";
import { Avatar } from "@/components/avatar";
import { EndMatchAction } from "@/components/end-match";
import { ChevronLeftIcon, HeartIcon, MoreIcon, SendIcon, SparkleIcon } from "@/components/icons";
import { MembershipButton } from "@/components/membership-button";
import { SafetyActions } from "@/components/safety-actions";
import { UNREAD_CHANGED_EVENT } from "@/components/unread";
import { Alert } from "@/components/ui/alert";
import { api } from "@/lib/api-client";
import { chatDateKey, formatChatDate, formatTime } from "@/lib/format";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { CHAT_MESSAGE_COLUMNS, type ChatMessage } from "./chat-message";
import { AfterMatchFeedback } from "./after-match-feedback";

/** 取り直しで1回に読む数 */
const CATCH_UP_SIZE = 200;

/** 一番下からこの高さまでは、一番下を見ているとみなす（px） */
const BOTTOM_MARGIN = 160;

/** ページの一番下まで動かす（下に固定した入力欄の分の余白も含めて、最後の1通が隠れないように） */
function scrollToBottom() {
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
}

/**
 * 本マッチング後のメッセージ（普通のマッチングアプリのやりとり）。
 * 送信は RLS 付きで messages に直接書き、お相手の送信と運営の非表示は Realtime の知らせ（非公開チャンネル。
 * 設計判断 179）を受けて読み直す。開いている間に届いたものは既読にする。
 * 送った文はすぐ吹き出しに出し、裏で順に送る。前のメッセージは「前のメッセージを読む」で足す（設計判断 253）。
 */
export function ChatRoom({
  matchId,
  me,
  myName,
  counterpartId,
  counterpartName,
  counterpartPhotoUrl,
  profileHref,
  topics,
  initialMessages,
  initialHasOlder,
  openedAt,
  closed,
  locked,
  lockedUnread,
  priceLabel,
  askFeedback = false,
}: {
  matchId: string;
  me: string;
  myName: string;
  counterpartId: string;
  counterpartName: string;
  counterpartPhotoUrl: string | undefined;
  profileHref: string | null;
  topics: string[];
  initialMessages: ChatMessage[];
  /** 読んだ分より前のメッセージがありそうか */
  initialHasOlder: boolean;
  /** 画面を開いた時刻（やり取りが止まっているかを見る） */
  openedAt: number;
  closed: boolean;
  /** メッセージの権利がない（女性以外で有料会員でない）。本文の代わりに有料会員の案内を出す */
  locked: boolean;
  lockedUnread: number;
  priceLabel: string | null;
  /** 本マッチングのあとの一言を聞く（まだ答えていない。設計判断 94） */
  askFeedback?: boolean;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState(initialMessages);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<OutgoingMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(initialHasOlder);
  const [older, setOlder] = useState<"idle" | "loading" | "failed">("idle");
  // 前のほうを読んでいる間に、お相手から届いた（下に知らせを出す）
  const [arrived, setArrived] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef(initialMessages);
  // 一番下（の近く）を見ているか。届いたときに下へ動かしてよいかを決める
  const atBottomRef = useRef(true);
  // 前のメッセージを足す直前の、ページの高さとスクロールの位置
  const anchorRef = useRef<{ height: number; top: number } | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  /** 運営が非表示にした・元に戻したメッセージを差し替える */
  const replaceMessage = useCallback((row: ChatMessage) => {
    setMessages((prev) => replaceChatMessage(prev, row));
  }, []);

  /** 届いたメッセージを、重複を除いて時刻順に加える */
  const addMessages = useCallback((rows: ChatMessage[]) => {
    setMessages((prev) => mergeChatMessages(prev, rows));
  }, []);

  const [outbox] = useState(() =>
    createChatOutbox({
      newId: () => crypto.randomUUID(),
      insert: (message, signal) =>
        getSupabaseBrowserClient()
          .from("messages")
          .insert({ ...message, match_id: matchId, sender_id: me })
          .select(CHAT_MESSAGE_COLUMNS)
          .abortSignal(signal)
          .single(),
      find: (id) =>
        getSupabaseBrowserClient()
          .from("messages")
          .select(CHAT_MESSAGE_COLUMNS)
          .eq("id", id)
          .eq("match_id", matchId)
          .eq("sender_id", me)
          .maybeSingle(),
      onChange: setPending,
      onSent: (message) => {
        addMessages([message]);
        // お相手の端末へすぐプッシュ通知で知らせる（設計判断 178）。待たずに次へ進み、失敗しても何も出さない
        // （15分読まれなければ、10分ごとのジョブがメールとプッシュ通知で知らせる）
        api.notifyMessage(message.id).catch(() => undefined);
      },
      onFailed: (error) => {
        // お相手が本マッチングを終えていたら、読み直して終了の表示にする
        if (error.code === "42501") router.refresh();
        return messageSendErrorText(error);
      },
    }),
  );

  useEffect(() => {
    // 権利がないあいだは、本文を受け取れないので購読も既読もしない
    if (locked) return;
    const supabase = getSupabaseBrowserClient();
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const markRead = () => {
      void supabase
        .rpc("mark_match_read", { p_match_id: matchId })
        .then(() => window.dispatchEvent(new Event(UNREAD_CHANGED_EVENT)));
    };

    // 購読が有効になるまで（と、タブが裏にいた間）に届いたメッセージを取り直す
    const catchUp = async () => {
      let since = chatCatchUpSince(messagesRef.current, me);
      for (;;) {
        let query = supabase
          .from("messages")
          .select(CHAT_MESSAGE_COLUMNS)
          .eq("match_id", matchId)
          .order("created_at")
          .limit(CATCH_UP_SIZE);
        if (since) query = query.gte("created_at", since);
        const { data } = await query;
        if (cancelled || !data || data.length === 0) return;
        const known = new Set(messagesRef.current.map((m) => m.id));
        addMessages(data);
        if (data.some((m) => m.sender_id !== me && !known.has(m.id))) markRead();
        // 1回で読み切れないほど届いていたら、続きを読む
        if (data.length < CATCH_UP_SIZE) return;
        since = data.at(-1)!.created_at;
      }
    };

    // 知らせの id のメッセージを、RLS 付きで読む（本文は Realtime に流さない。読む権利がなければ何も返らない）
    const fetchMessage = async (id: string) => {
      const { data } = await supabase
        .from("messages")
        .select(CHAT_MESSAGE_COLUMNS)
        .eq("id", id)
        .eq("match_id", matchId)
        .maybeSingle();
      return cancelled ? null : data;
    };

    const subscribe = async () => {
      // ログイン中のトークンを Realtime に渡してから購読する。非公開のチャンネルは、渡したトークンの本人の分しか
      // 購読できない（渡す前に購読すると匿名として扱われ、断られる）
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase
        // この本マッチングで自分が受け取る非公開のチャンネル（設計判断 179）。DB のトリガーが id だけを送ってくる
        .channel(chatTopic(matchId, me), { config: { private: true } })
        .on("broadcast", { event: CHAT_EVENTS.created }, ({ payload }) => {
          const id = chatEventMessageId(payload);
          // 取り直しで先に読めていれば、読み直さない
          if (!id || messagesRef.current.some((m) => m.id === id)) return;
          void fetchMessage(id).then((row) => {
            if (!row) return;
            addMessages([row]);
            if (row.sender_id !== me) markRead();
          });
        })
        // 利用者はメッセージを書き換えられない。届くのは運営の非表示と、その取り消しだけ
        .on("broadcast", { event: CHAT_EVENTS.updated }, ({ payload }) => {
          const id = chatEventMessageId(payload);
          if (!id) return;
          void fetchMessage(id).then((row) => {
            if (row) replaceMessage(row);
          });
        })
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            failures = 0;
            void catchUp();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            // 間隔を空けて購読し直す（1秒、2秒、4秒…最大30秒）
            const failed = channel;
            channel = null;
            if (failed) void supabase.removeChannel(failed);
            retryTimer = setTimeout(
              () => void subscribe(),
              Math.min(30_000, 1_000 * 2 ** failures),
            );
            failures += 1;
          }
        });
    };

    // タブが前に戻ったら、届いていた分を取り直す（裏のタブでは接続が切れることがある。
    // ほかの端末から自分が送った分も、新しいメッセージの知らせはお相手にだけ届くので、ここで取る）
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void catchUp();
    };

    markRead();
    void subscribe();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [matchId, me, addMessages, replaceMessage, locked]);

  const rows = useMemo(() => chatRows(messages, pending, me), [messages, pending, me]);
  const last = messages.at(-1);
  const lastId = last?.id;
  const lastTheirs = last !== undefined && last.sender_id !== me;

  useEffect(() => {
    const onScroll = () => {
      const { scrollHeight } = document.documentElement;
      atBottomRef.current = scrollHeight - window.innerHeight - window.scrollY < BOTTOM_MARGIN;
      if (atBottomRef.current) setArrived(false);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // 一番下を見ているときは、下に増えたら（届いた・送った・送れなかった）一番下へ動かす
  useEffect(() => {
    if (atBottomRef.current) scrollToBottom();
  }, [lastId, pending]);

  // 前のほうを読んでいる間にお相手から届いたときは、動かさずに知らせる
  useEffect(() => {
    if (lastTheirs && !atBottomRef.current) setArrived(true);
  }, [lastId, lastTheirs]);

  // 前のメッセージを上に足しても、読んでいた所を動かさない
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    anchorRef.current = null;
    window.scrollTo({
      top: anchor.top + document.documentElement.scrollHeight - anchor.height,
      behavior: "instant",
    });
  }, [messages]);

  async function loadOlder() {
    const oldest = messagesRef.current[0]?.created_at;
    if (!oldest || older === "loading") return;
    setOlder("loading");
    const { data, error } = await getSupabaseBrowserClient()
      .from("messages")
      .select(CHAT_MESSAGE_COLUMNS)
      .eq("match_id", matchId)
      .lt("created_at", oldest)
      .order("created_at", { ascending: false })
      .limit(CHAT_PAGE_SIZE);
    if (error) {
      setOlder("failed");
      return;
    }
    if (data.length > 0) {
      anchorRef.current = {
        height: document.documentElement.scrollHeight,
        top: window.scrollY,
      };
      addMessages(data);
    }
    setHasOlder(data.length === CHAT_PAGE_SIZE);
    setOlder("idle");
  }

  // 入力欄は内容に合わせて高さを変える（最大5行ほど）
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  function send(event?: FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body) return;
    // 前のほうを読んでいても、送ったら一番下へ
    atBottomRef.current = true;
    outbox.send(body);
    setDraft("");
    // 続けて書けるように、入力欄に戻す
    inputRef.current?.focus();
  }

  const suggestion =
    closed || locked || pending.length > 0 ? null : chatTopicSuggestion(messages, me, openedAt);

  function pickIdea(idea: string, ideas: string[]) {
    setDraft((current) => applyChatIdea(current, idea, ideas));
    inputRef.current?.focus();
  }

  return (
    <div className="space-y-4">
      <div className="sticky top-14 z-10 -mx-4 -mt-5 flex items-center gap-2 border-b border-line bg-surface/95 px-2 py-2 backdrop-blur">
        <Link
          href={PATHS.messages}
          aria-label="メッセージ一覧へ戻る"
          className="flex size-10 items-center justify-center rounded-full text-ink"
        >
          <ChevronLeftIcon />
        </Link>
        {profileHref ? (
          <Link
            href={profileHref}
            className="flex min-w-0 flex-1 items-center gap-2"
            aria-label={`${counterpartName}さんのプロフィール`}
          >
            <Avatar name={counterpartName} url={counterpartPhotoUrl} size={36} />
            <span className="truncate font-bold">{counterpartName}</span>
          </Link>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <Avatar name={counterpartName} url={counterpartPhotoUrl} size={36} />
            <span className="truncate font-bold">{counterpartName}</span>
          </span>
        )}
        <button
          type="button"
          aria-label="メニュー"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className="flex size-10 items-center justify-center rounded-full text-ink"
        >
          <MoreIcon />
        </button>
      </div>

      {menuOpen ? (
        <div className="space-y-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
          {profileHref ? (
            <Link
              href={profileHref}
              className="block text-sm font-bold text-brand dark:text-brand-strong"
            >
              プロフィールとAIどうしの会話を見る
            </Link>
          ) : null}
          <EndMatchAction matchId={matchId} counterpartName={counterpartName} closed={closed} />
          <SafetyActions
            counterpartId={counterpartId}
            counterpartName={counterpartName}
            matchId={matchId}
            canBlock={!closed}
          />
        </div>
      ) : null}

      <h1 className="sr-only">{counterpartName}さんとのメッセージ</h1>

      {askFeedback ? <AfterMatchFeedback matchId={matchId} /> : null}

      {locked ? (
        <section className="space-y-4 rounded-[var(--radius-card)] bg-gradient-to-br from-brand-soft to-surface p-5 text-center">
          <div className="flex items-center justify-center">
            <Avatar name={counterpartName} url={counterpartPhotoUrl} size={72} />
            <span className="z-10 -ml-2 flex size-9 items-center justify-center rounded-full bg-surface text-brand dark:text-brand-strong shadow">
              <HeartIcon filled width={18} height={18} />
            </span>
          </div>
          <p className="text-lg font-extrabold">{counterpartName}さんと本マッチングしました！</p>
          {lockedUnread > 0 ? (
            <p className="rounded-2xl bg-surface px-4 py-3 font-bold text-brand-strong">
              {counterpartName}さんからメッセージが{lockedUnread}件届いています
            </p>
          ) : null}
          <p className="text-sm">
            メッセージを読む・送るには、有料会員への登録が必要です。
            {priceLabel ? <span className="block font-bold">{priceLabel}</span> : null}
            {priceLabel ? (
              <span className="block text-xs text-muted">{MEMBERSHIP_LONG_PLANS_NOTE}</span>
            ) : null}
          </p>
          {!closed ? (
            <MembershipButton
              mode="checkout"
              label="有料会員になってメッセージする"
              returnTo={`${PATHS.messages}/${matchId}`}
            />
          ) : null}
          <p className="text-xs text-muted">AIマッチングと本マッチングは、どなたも無料です。</p>
          <p className="flex justify-center gap-4 text-xs text-muted">
            <Link href={PATHS.pricing} className="underline">
              料金プラン
            </Link>
            <Link href={PATHS.commerce} className="underline">
              特定商取引法に基づく表記
            </Link>
          </p>
        </section>
      ) : rows.length === 0 ? (
        <section className="space-y-4 rounded-[var(--radius-card)] bg-gradient-to-br from-brand-soft to-surface p-5 text-center">
          <div className="flex items-center justify-center">
            <Avatar name={counterpartName} url={counterpartPhotoUrl} size={72} />
            <span className="z-10 -ml-2 flex size-9 items-center justify-center rounded-full bg-surface text-brand dark:text-brand-strong shadow">
              <HeartIcon filled width={18} height={18} />
            </span>
          </div>
          <div>
            <p className="text-lg font-extrabold">{counterpartName}さんと本マッチングしました！</p>
            <p className="mt-1 text-sm text-muted">ここからは、本人どうしのメッセージです。</p>
          </div>
          {topics.length > 0 ? (
            <div className="rounded-2xl bg-surface px-4 py-3 text-left text-sm">
              <p className="flex items-center gap-1 text-xs font-bold text-brand-strong">
                <SparkleIcon width={14} height={14} />
                AIどうしの会話から
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {topics.slice(0, 2).map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {!closed ? (
            <div className="space-y-2 text-left">
              <p className="text-xs font-bold text-muted">
                最初のメッセージの例（タップで入力欄に入ります）
              </p>
              <ul className="space-y-2">
                {firstMessageIdeas(myName, counterpartName).map((idea, _, ideas) => (
                  <li key={idea}>
                    <button
                      type="button"
                      onClick={() => pickIdea(idea, ideas)}
                      className="w-full rounded-2xl border border-line bg-surface px-4 py-2.5 text-left text-sm"
                    >
                      {idea}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : (
        <>
          {hasOlder ? (
            <div className="space-y-2 text-center">
              {older === "failed" ? <Alert tone="danger">{CHAT_TEXT.olderFailed}</Alert> : null}
              <button
                type="button"
                onClick={() => void loadOlder()}
                disabled={older === "loading"}
                className="min-h-11 rounded-full border border-line bg-surface px-5 text-sm font-bold text-brand disabled:opacity-60 dark:text-brand-strong"
              >
                {older === "loading" ? CHAT_TEXT.olderLoading : CHAT_TEXT.older}
              </button>
            </div>
          ) : null}
          <ol
            className="space-y-2 [overflow-anchor:none]"
            aria-label="これまでのメッセージ"
            aria-live="polite"
          >
            {rows.map((m, i) => {
              const mine = m.sender_id === me;
              const prev = rows[i - 1];
              const newDay = !prev || chatDateKey(prev.created_at) !== chatDateKey(m.created_at);
              const firstOfGroup = newDay || !prev || prev.sender_id !== m.sender_id;
              const hidden = m.hidden_at !== null;
              const note = messageCautionNote(m, me);
              const failed = m.outgoing?.error ?? null;
              const bubble = hidden
                ? // 運営が非表示にしたメッセージ（本文は決まった文言）。ふつうの吹き出しと見分けられるようにする
                  `${mine ? "rounded-br-md" : "rounded-bl-md"} border border-dashed border-line italic text-muted`
                : mine
                  ? `rounded-br-md bg-brand text-white ${m.outgoing ? "opacity-60" : ""}`
                  : "rounded-bl-md bg-surface text-ink";
              return (
                <li key={m.id}>
                  {newDay ? (
                    <p className="my-3 text-center text-xs text-muted">
                      <span className="rounded-full bg-surface px-3 py-1">
                        {formatChatDate(m.created_at)}
                      </span>
                    </p>
                  ) : null}
                  <div className={`flex items-end gap-2 ${mine ? "justify-end" : "justify-start"}`}>
                    {!mine ? (
                      firstOfGroup ? (
                        <Avatar name={counterpartName} url={counterpartPhotoUrl} size={32} />
                      ) : (
                        <span className="w-8 shrink-0" aria-hidden="true" />
                      )
                    ) : null}
                    {mine && !failed ? (
                      <span className="shrink-0 pb-0.5 text-[11px] text-muted">
                        {m.outgoing ? CHAT_TEXT.sending : formatTime(m.created_at)}
                      </span>
                    ) : null}
                    <p
                      className={`max-w-[72%] whitespace-pre-wrap break-words rounded-[20px] px-4 py-2 text-sm leading-relaxed ${bubble}`}
                    >
                      <span className="sr-only">
                        {mine ? "あなた：" : `${counterpartName}さん：`}
                      </span>
                      {m.body}
                    </p>
                    {!mine ? (
                      <span className="shrink-0 pb-0.5 text-[11px] text-muted">
                        {formatTime(m.created_at)}
                      </span>
                    ) : null}
                  </div>
                  {failed ? (
                    <div role="alert" className="mt-1 space-y-1 text-right text-xs text-danger">
                      <p>{failed}</p>
                      <p className="flex justify-end gap-4 font-bold">
                        {!closed ? (
                          <button
                            type="button"
                            onClick={() => outbox.retry(m.id)}
                            className="min-h-9 underline"
                          >
                            {CHAT_TEXT.retry}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => outbox.discard(m.id)}
                          className="min-h-9 underline"
                        >
                          {CHAT_TEXT.discard}
                        </button>
                      </p>
                    </div>
                  ) : null}
                  {note ? (
                    // 詐欺・勧誘のおそれ（設計判断 79）。お相手から届いたメッセージのすぐ下に出す
                    <p
                      role="note"
                      className="ml-10 mt-1 max-w-[80%] rounded-xl bg-warn-soft px-3 py-2 text-xs leading-relaxed text-warn"
                    >
                      {note}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {suggestion ? (
            <section className="space-y-2 rounded-[var(--radius-card)] bg-brand-soft p-4">
              <h2 className="flex items-start gap-1 text-xs font-bold text-brand-strong">
                <SparkleIcon width={14} height={14} className="mt-0.5 shrink-0" />
                {suggestion.title}
              </h2>
              <ul className="space-y-2">
                {suggestion.ideas.map((idea) => (
                  <li key={idea}>
                    <button
                      type="button"
                      onClick={() => pickIdea(idea, suggestion.ideas)}
                      className="w-full rounded-2xl border border-line bg-surface px-4 py-2.5 text-left text-sm"
                    >
                      {idea}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {closed ? (
        <Alert title="この本マッチングは終了しました">メッセージは送れません。</Alert>
      ) : locked ? null : (
        <form
          method="post"
          onSubmit={send}
          className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        >
          {arrived ? (
            <button
              type="button"
              onClick={scrollToBottom}
              className="absolute -top-12 left-1/2 min-h-9 -translate-x-1/2 rounded-full bg-brand px-4 text-sm font-bold text-white shadow"
            >
              {CHAT_TEXT.newer} ↓
            </button>
          ) : null}
          <div className="mx-auto flex max-w-md items-end gap-2 px-3 py-2">
            <label htmlFor="message" className="sr-only">
              メッセージを入力
            </label>
            <textarea
              ref={inputRef}
              id="message"
              value={draft}
              maxLength={MESSAGE_MAX_LENGTH}
              rows={1}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="メッセージを入力"
              className="max-h-36 min-h-11 flex-1 resize-none rounded-[22px] border border-line bg-canvas px-4 py-2.5 text-base leading-snug focus:border-brand focus:outline-none"
            />
            <button
              type="submit"
              aria-label="送信"
              disabled={!draft.trim()}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-white disabled:opacity-40"
            >
              <SendIcon width={20} height={20} />
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

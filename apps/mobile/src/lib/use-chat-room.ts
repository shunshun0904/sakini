import type { RealtimeChannel } from "@supabase/supabase-js";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  CHAT_EVENTS,
  CHAT_MESSAGE_COLUMNS,
  CHAT_PAGE_SIZE,
  chatCatchUpSince,
  chatEventMessageId,
  chatTopic,
  createChatOutbox,
  mergeChatMessages,
  messageSendErrorText,
  replaceChatMessage,
  type ChatMessage,
  type OutgoingMessage,
} from "@sakini/shared";
import type { AppApi } from "./api";
import { markMatchRead } from "./messages";
import { clearOpenChat, setOpenChat } from "./push";
import type { AppSupabase } from "./supabase";

/** 取り直しで1回に読む数 */
const CATCH_UP_SIZE = 200;

/**
 * 本マッチング後のやり取り（Web の messages/[matchId]/chat-room.tsx と同じ流れ）。
 * 送信は RLS 付きで messages に直接書き、お相手の送信と運営の非表示は Realtime の知らせ（非公開チャンネル。
 * 設計判断 179）を受けて読み直す。画面を開いている間に届いたものは既読にする。アプリでは次も行う：
 *   - 画面を離れている間（プロフィールを開いたときなど）は購読をやめ、既読にしない
 *   - アプリが前面に戻ったら、届いていた分を取り直して既読にする（裏にいる間は接続が切れることがある。
 *     ほかの端末から自分が送った分も、新しいメッセージの知らせはお相手にだけ届くので、ここで取る）
 *   - 開いている間に届いた、このチャットのプッシュ通知は画面の上に出さない（設計判断 178）
 *   - 送った文はすぐ吹き出しに出し（pending）、裏で順に送る（設計判断 253）
 *   - 送れたら、お相手の端末へすぐプッシュ通知で知らせるよう API に頼む（設計判断 178）
 * 読む権利がない（鍵の画面）ときは、本文を受け取れないので購読も既読もしない。
 */
export function useChatRoom({
  supabase,
  api,
  matchId,
  me,
  initialMessages,
  initialHasOlder,
  locked,
  onEnded,
}: {
  supabase: AppSupabase;
  api: Pick<AppApi, "notifyMessage">;
  matchId: string;
  me: string;
  initialMessages: ChatMessage[];
  /** 読んだ分より前のメッセージがありそうか */
  initialHasOlder: boolean;
  locked: boolean;
  /** 送ろうとしたら、もう終わっていた（お相手が本マッチングを終えたなど） */
  onEnded: () => void;
}) {
  const [messages, setMessages] = useState(initialMessages);
  const messagesRef = useRef(initialMessages);
  const [pending, setPending] = useState<OutgoingMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(initialHasOlder);
  const onEndedRef = useRef(onEnded);

  useEffect(() => {
    messagesRef.current = messages;
    onEndedRef.current = onEnded;
  }, [messages, onEnded]);

  const addMessages = useCallback((rows: ChatMessage[]) => {
    setMessages((prev) => mergeChatMessages(prev, rows));
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (locked) return;
      setOpenChat(matchId);
      let channel: RealtimeChannel | null = null;
      let cancelled = false;
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      let failures = 0;

      const markRead = () => {
        void markMatchRead(supabase, matchId);
      };

      // 購読が有効になるまで（と、アプリが裏にいた間）に届いたメッセージを取り直す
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
        // 購読できない（渡す前だと匿名として扱われ、断られる）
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
              if (row) setMessages((prev) => replaceChatMessage(prev, row));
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

      markRead();
      void subscribe();
      const appState = AppState.addEventListener("change", (state) => {
        if (state === "active") {
          void catchUp();
          markRead();
        }
      });
      return () => {
        cancelled = true;
        clearOpenChat(matchId);
        clearTimeout(retryTimer);
        appState.remove();
        if (channel) void supabase.removeChannel(channel);
      };
    }, [supabase, matchId, me, locked, addMessages]),
  );

  const [outbox] = useState(() =>
    createChatOutbox({
      newId: randomUUID,
      insert: (message, signal) =>
        supabase
          .from("messages")
          .insert({ ...message, match_id: matchId, sender_id: me })
          .select(CHAT_MESSAGE_COLUMNS)
          .abortSignal(signal)
          .single(),
      find: (id) =>
        supabase
          .from("messages")
          .select(CHAT_MESSAGE_COLUMNS)
          .eq("id", id)
          .eq("match_id", matchId)
          .eq("sender_id", me)
          .maybeSingle(),
      onChange: setPending,
      onSent: (message) => {
        addMessages([message]);
        // お相手の端末へすぐプッシュ通知で知らせる（設計判断 178）。待たずに戻り、失敗しても何も出さない
        // （15分読まれなければ、10分ごとのジョブがメールとプッシュ通知で知らせる）
        api.notifyMessage(message.id).catch(() => undefined);
      },
      onFailed: (error) => {
        if (error.code === "42501") onEndedRef.current();
        return messageSendErrorText(error);
      },
    }),
  );

  /** 前のメッセージを読んで足す。読めなかったら false */
  const loadOlder = useCallback(async (): Promise<boolean> => {
    const oldest = messagesRef.current[0]?.created_at;
    if (!oldest) return true;
    const { data, error } = await supabase
      .from("messages")
      .select(CHAT_MESSAGE_COLUMNS)
      .eq("match_id", matchId)
      .lt("created_at", oldest)
      .order("created_at", { ascending: false })
      .limit(CHAT_PAGE_SIZE);
    if (error) return false;
    addMessages(data);
    setHasOlder(data.length === CHAT_PAGE_SIZE);
    return true;
  }, [supabase, matchId, addMessages]);

  return { messages, pending, hasOlder, loadOlder, outbox };
}

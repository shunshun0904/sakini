import type { RealtimeChannel } from "@supabase/supabase-js";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  CHAT_EVENTS,
  CHAT_MESSAGE_COLUMNS,
  chatEventMessageId,
  chatTopic,
  mergeChatMessages,
  messageSendErrorText,
  replaceChatMessage,
  type ChatMessage,
} from "@sakini/shared";
import type { AppApi } from "./api";
import { markMatchRead } from "./messages";
import { clearOpenChat, setOpenChat } from "./push";
import type { AppSupabase } from "./supabase";

/**
 * 本マッチング後のやり取り（Web の messages/[matchId]/chat-room.tsx と同じ流れ）。
 * 送信は RLS 付きで messages に直接書き、お相手の送信と運営の非表示は Realtime の知らせ（非公開チャンネル。
 * 設計判断 179）を受けて読み直す。画面を開いている間に届いたものは既読にする。アプリでは次も行う：
 *   - 画面を離れている間（プロフィールを開いたときなど）は購読をやめ、既読にしない
 *   - アプリが前面に戻ったら、届いていた分を取り直して既読にする（裏にいる間は接続が切れることがある。
 *     ほかの端末から自分が送った分も、新しいメッセージの知らせはお相手にだけ届くので、ここで取る）
 *   - 開いている間に届いた、このチャットのプッシュ通知は画面の上に出さない（設計判断 178）
 *   - 送れたら、お相手の端末へすぐプッシュ通知で知らせるよう API に頼む（設計判断 178）
 * 読む権利がない（鍵の画面）ときは、本文を受け取れないので購読も既読もしない。
 */
export function useChatRoom({
  supabase,
  api,
  matchId,
  me,
  initialMessages,
  locked,
}: {
  supabase: AppSupabase;
  api: Pick<AppApi, "notifyMessage">;
  matchId: string;
  me: string;
  initialMessages: ChatMessage[];
  locked: boolean;
}) {
  const [messages, setMessages] = useState(initialMessages);
  const messagesRef = useRef(initialMessages);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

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
        const last = messagesRef.current.at(-1)?.created_at;
        let query = supabase
          .from("messages")
          .select(CHAT_MESSAGE_COLUMNS)
          .eq("match_id", matchId)
          .order("created_at")
          .limit(200);
        if (last) query = query.gte("created_at", last);
        const { data } = await query;
        if (cancelled || !data || data.length === 0) return;
        addMessages(data);
        if (data.some((m) => m.sender_id !== me)) markRead();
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

  /** 送る。送れなかったら理由の文言を返す */
  const send = useCallback(
    async (body: string): Promise<string | null> => {
      const { data, error } = await supabase
        .from("messages")
        .insert({ match_id: matchId, sender_id: me, body })
        .select(CHAT_MESSAGE_COLUMNS)
        .single();
      if (error) return messageSendErrorText(error);
      if (data) {
        addMessages([data]);
        // お相手の端末へすぐプッシュ通知で知らせる（設計判断 178）。待たずに戻り、失敗しても何も出さない
        // （15分読まれなければ、10分ごとのジョブがメールとプッシュ通知で知らせる）
        api.notifyMessage(data.id).catch(() => undefined);
      }
      return null;
    },
    [supabase, api, matchId, me, addMessages],
  );

  return { messages, send };
}

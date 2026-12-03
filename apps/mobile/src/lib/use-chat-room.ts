import type { RealtimeChannel } from "@supabase/supabase-js";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  CHAT_MESSAGE_COLUMNS,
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
 * 送信は RLS 付きで messages に直接書き、お相手の送信と運営の非表示は Realtime で受け取る。
 * 画面を開いている間に届いたものは既読にする。アプリでは次も行う：
 *   - 画面を離れている間（プロフィールを開いたときなど）は購読をやめ、既読にしない
 *   - アプリが前面に戻ったら、届いていた分を取り直して既読にする（裏にいる間は接続が切れることがある）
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

      const subscribe = async () => {
        // ログイン中のトークンを Realtime に渡してから購読する（渡す前だと匿名として扱われ、RLS で届かない）
        await supabase.realtime.setAuth();
        if (cancelled) return;
        channel = supabase
          // wait：サーバー側で変更の配信が始まってから SUBSCRIBED を返させる（取りこぼしを防ぐ）
          .channel(`match:${matchId}`, { config: { postgres_changes_options: { wait: true } } })
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "messages",
              filter: `match_id=eq.${matchId}`,
            },
            (payload) => {
              const row = payload.new as ChatMessage;
              addMessages([row]);
              if (row.sender_id !== me) markRead();
            },
          )
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "messages",
              filter: `match_id=eq.${matchId}`,
            },
            // 利用者はメッセージを書き換えられない。届くのは運営の非表示と、その取り消しだけ
            (payload) =>
              setMessages((prev) => replaceChatMessage(prev, payload.new as ChatMessage)),
          )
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

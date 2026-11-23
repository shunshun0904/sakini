"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { formatTime } from "@/lib/format";

export type ChatMessage = { id: string; sender_id: string; body: string; created_at: string };

const MAX_LENGTH = 2000;

/**
 * メッセージのやりとり。送信は RLS 付きで messages に直接書き、相手の送信は Realtime で受け取る。
 * 画面を開いている間に届いたメッセージは既読にする。
 */
export function ChatRoom({
  matchId,
  me,
  counterpartName,
  initialMessages,
  closed,
}: {
  matchId: string;
  me: string;
  counterpartName: string;
  initialMessages: ChatMessage[];
  closed: boolean;
}) {
  const [messages, setMessages] = useState(initialMessages);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    void supabase.rpc("mark_match_read", { p_match_id: matchId });
    void (async () => {
      // ログイン中のトークンを Realtime に渡してから購読する。渡す前に購読すると匿名として扱われ、
      // RLS によって相手のメッセージを受け取れない
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase
        .channel(`match:${matchId}`)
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
            setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]));
            if (row.sender_id !== me) void supabase.rpc("mark_match_read", { p_match_id: matchId });
          },
        )
        .subscribe();
    })();
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [matchId, me]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    const supabase = getSupabaseBrowserClient();
    const { data, error: insertError } = await supabase
      .from("messages")
      .insert({ match_id: matchId, sender_id: me, body })
      .select("id, sender_id, body, created_at")
      .single();
    if (insertError) {
      setError(
        insertError.hint === "rate_limited"
          ? "続けて送信しています。少し時間をおいてから送ってください。"
          : insertError.code === "42501"
            ? "このマッチは終了しているため、メッセージを送れません。"
            : "送信できませんでした。通信状態を確認して、もう一度お試しください。",
      );
    } else if (data) {
      setMessages((prev) => (prev.some((m) => m.id === data.id) ? prev : [...prev, data]));
      setDraft("");
    }
    setSending(false);
  }

  return (
    <div className="space-y-4">
      {messages.length === 0 ? (
        <p className="text-center text-sm text-muted">
          マッチが成立しました。{counterpartName}さんにメッセージを送ってみましょう。
        </p>
      ) : (
        <ol className="space-y-3" aria-label="これまでのメッセージ" aria-live="polite">
          {messages.map((m) => {
            const mine = m.sender_id === me;
            return (
              <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] space-y-1 ${mine ? "text-right" : "text-left"}`}>
                  <p
                    className={`whitespace-pre-wrap break-words rounded-2xl px-4 py-2 text-left text-sm leading-relaxed ${
                      mine ? "bg-brand text-white" : "border border-line bg-surface"
                    }`}
                  >
                    {m.body}
                  </p>
                  <p className="text-xs text-muted">
                    {mine ? "" : `${counterpartName}さん・`}
                    {formatTime(m.created_at)}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div ref={bottomRef} />

      {closed ? (
        <Alert title="このマッチは終了しました">メッセージは送れません。</Alert>
      ) : (
        <form onSubmit={send} className="space-y-2">
          <label htmlFor="message" className="sr-only">
            メッセージを入力
          </label>
          <textarea
            id="message"
            value={draft}
            maxLength={MAX_LENGTH}
            rows={3}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="メッセージを入力"
            className="w-full rounded-xl border border-line bg-surface px-4 py-3 text-base focus:border-brand focus:outline-none"
          />
          <p className="text-xs text-muted">
            連絡先の交換は、相手を信頼できると感じてからにしましょう。困ったときは通報できます。
          </p>
          <Button type="submit" loading={sending} disabled={!draft.trim()}>
            送信
          </Button>
        </form>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

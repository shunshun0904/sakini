"use client";

import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { ApiError } from "@sakini/api-client";
import {
  AI_CHAT_PENDING_MS,
  AI_CHAT_QUESTION_MAX,
  AI_CHAT_TEXT,
  aiChatLimitText,
  aiChatTurnsLeft,
  type AiChatResponse,
} from "@sakini/shared";
import { AiChatTurnList } from "@/components/ai-chat-turns";
import { SparkleIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { inputClass } from "@/components/ui/field";
import { api } from "@/lib/api-client";

/** 返事を作っている質問があるとき、会話を読み直す間隔（ミリ秒） */
const POLL_MS = 4000;

/**
 * AIとの会話（設計判断 190）の話す欄。自分宛ての提案のお相手の AI に、いいね・見送るを決める前に質問する。
 * 会話はお相手も読めることを、送る前に伝える。送ると返事ができるまで数秒待つ（API が返事まで返す）。
 * 読み込んだときに返事を作っている質問（別のタブで送ったなど）があれば、返事が届くまで読み直す
 */
export function AiChatTalk({
  proposalId,
  counterpartName,
  initial,
}: {
  proposalId: string;
  counterpartName: string;
  initial: AiChatResponse["talk"];
}) {
  const id = useId();
  const [turns, setTurns] = useState(initial.turns);
  const [usage, setUsage] = useState(initial.usage);
  const [available, setAvailable] = useState(initial.available);
  const [enjoyed, setEnjoyed] = useState(initial.enjoyed);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [savingEnjoyed, setSavingEnjoyed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const turnsLeft = aiChatTurnsLeft(usage);
  const limitText = aiChatLimitText(usage);
  const answered = turns.some((turn) => turn.answer !== null);
  const waiting = !sending && turns.some((turn) => turn.answer === null);

  const reload = useCallback(async () => {
    try {
      const { talk } = await api.aiChat.get(proposalId);
      setTurns(talk.turns);
      setUsage(talk.usage);
      setAvailable(talk.available);
      setEnjoyed(talk.enjoyed);
    } catch {
      // 読み直せなくても、いまの表示のままにする（次の読み直しか、送るときに分かる）
    }
  }, [proposalId]);

  // 返事を作っている質問は、3分を過ぎると API が返さなくなるので、それまで読み直せば止まる
  useEffect(() => {
    if (!waiting) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > AI_CHAT_PENDING_MS + POLL_MS) {
        window.clearInterval(timer);
        return;
      }
      void reload();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, reload]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = text.trim();
    if (!question || sending) return;
    setSending(true);
    setError(null);
    // 返事ができるまで、送った質問と「返事を作っています…」を先に出す（仮の番号は負の数）
    const tempId = -Date.now();
    setTurns((current) => [
      ...current,
      {
        id: tempId,
        question,
        answer: null,
        createdAt: new Date().toISOString(),
        answeredAt: null,
      },
    ]);
    setText("");
    try {
      const result = await api.aiChat.send(proposalId, { question });
      setTurns((current) => current.map((turn) => (turn.id === tempId ? result.turn : turn)));
      setUsage(result.usage);
    } catch (e) {
      setTurns((current) => current.filter((turn) => turn.id !== tempId));
      setText(question);
      setError(e instanceof ApiError ? e.message : AI_CHAT_TEXT.sendFailed);
      if (e instanceof ApiError) {
        if (e.code === "precondition_failed") setAvailable(false);
        // 回数や人数の上限・前の質問の返事を作っている：いまの回数と会話を読み直す
        else if (e.code === "rate_limited" || e.code === "conflict") void reload();
      }
    } finally {
      setSending(false);
    }
  }

  async function toggleEnjoyed() {
    const next = !enjoyed;
    setSavingEnjoyed(true);
    setError(null);
    setEnjoyed(next);
    try {
      const result = await api.aiChat.setEnjoyed(proposalId, { enjoyed: next });
      setEnjoyed(result.enjoyed);
    } catch (e) {
      setEnjoyed(!next);
      setError(e instanceof ApiError ? e.message : AI_CHAT_TEXT.sendFailed);
    } finally {
      setSavingEnjoyed(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div className="space-y-2">
        <h2 className="flex items-center gap-1.5 font-bold text-brand-strong">
          <SparkleIcon width={18} height={18} />
          {AI_CHAT_TEXT.title(counterpartName)}
        </h2>
        <p className="text-sm leading-relaxed">{AI_CHAT_TEXT.lead(counterpartName)}</p>
        <p
          id={`${id}-notice`}
          className="rounded-xl border border-line bg-surface px-3 py-2 text-xs leading-relaxed"
        >
          {AI_CHAT_TEXT.notice(counterpartName)}
        </p>
      </div>

      {turns.length > 0 ? (
        <AiChatTurnList
          turns={turns}
          questionLabel={AI_CHAT_TEXT.you}
          answerLabel={AI_CHAT_TEXT.counterpartAi(counterpartName)}
          mine="question"
          label={AI_CHAT_TEXT.title(counterpartName)}
          live
        />
      ) : null}

      {answered ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            aria-pressed={enjoyed}
            aria-describedby={`${id}-enjoyed-help`}
            disabled={savingEnjoyed}
            onClick={toggleEnjoyed}
            className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-4 text-sm font-bold transition-colors disabled:opacity-60 ${
              enjoyed
                ? "border-brand bg-brand text-white"
                : "border-line bg-surface text-ink hover:border-brand"
            }`}
          >
            <SparkleIcon width={15} height={15} />
            {AI_CHAT_TEXT.enjoyed}
          </button>
          <p id={`${id}-enjoyed-help`} className="text-xs text-muted">
            {AI_CHAT_TEXT.enjoyedHelp}
          </p>
        </div>
      ) : null}

      {available ? (
        <form method="post" onSubmit={send} className="space-y-2">
          <label htmlFor={`${id}-question`} className="block text-sm font-bold">
            {AI_CHAT_TEXT.questionLabel}
          </label>
          <textarea
            id={`${id}-question`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={AI_CHAT_QUESTION_MAX}
            rows={3}
            placeholder={AI_CHAT_TEXT.placeholder}
            disabled={turnsLeft === 0}
            aria-describedby={`${id}-notice ${id}-left`}
            className={`${inputClass} min-h-24 disabled:opacity-60`}
          />
          <div className="flex items-start justify-between gap-3 text-xs text-muted">
            <p id={`${id}-left`}>{limitText ?? AI_CHAT_TEXT.turnsLeft(turnsLeft)}</p>
            <p className="shrink-0 tabular-nums">
              {text.length}/{AI_CHAT_QUESTION_MAX}
            </p>
          </div>
          <Button type="submit" loading={sending} disabled={turnsLeft === 0 || text.trim() === ""}>
            {AI_CHAT_TEXT.send}
          </Button>
        </form>
      ) : null}

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {available && answered ? (
        <p className="text-sm font-bold text-brand-strong">
          {AI_CHAT_TEXT.continueWithPerson(counterpartName)}
        </p>
      ) : null}
    </Card>
  );
}

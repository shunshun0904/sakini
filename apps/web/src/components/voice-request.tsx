"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  toggleVoiceRequestChoice,
  VOICE_REQUEST_CHOICES,
  VOICE_REQUEST_MAX_LENGTH,
  VOICE_REQUEST_TEXT,
  type VoiceRequestItem,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";

/**
 * 「私らしくない」（設計判断 251）。自分のAIの発言の下に置き、押すと「こう言ってほしい」の1行の欄を開く。
 * 欄の上には、よくある希望を選ぶだけのボタンを置く（設計判断 260）。夜にあなたのAIを作り直すときに
 * 話し方へ入り、新しいお相手との会話から使う。お相手には見えない
 */
export function VoiceRequestAction({
  sessionId,
  turn,
  content,
  saved: initialSaved,
}: {
  sessionId: string;
  turn: number;
  content: string;
  /** この発言に、もう希望を残しているか */
  saved: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim().length === 0) {
      setError(VOICE_REQUEST_TEXT.empty);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.voiceRequests.add({ sessionId, turn, request: text });
      setDone(true);
      setOpen(false);
    } catch (e) {
      setError(
        e instanceof ApiError ? (e.details?.request ?? e.message) : VOICE_REQUEST_TEXT.failed,
      );
    } finally {
      setPending(false);
    }
  }

  if (done || (initialSaved && !open)) {
    return (
      <p role={done ? "status" : undefined} className="text-xs text-muted">
        {done ? VOICE_REQUEST_TEXT.done : VOICE_REQUEST_TEXT.saved}
      </p>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        aria-label={VOICE_REQUEST_TEXT.openLabel(content)}
        className="-my-1 min-h-8 text-xs text-muted underline"
        onClick={() => setOpen(true)}
      >
        {VOICE_REQUEST_TEXT.open}
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-3 rounded-2xl border border-line p-4 text-left"
    >
      <div
        role="group"
        aria-label={VOICE_REQUEST_TEXT.choicesLabel}
        className="flex flex-wrap gap-2"
      >
        {VOICE_REQUEST_CHOICES.map((choice, index) => {
          const next = toggleVoiceRequestChoice(text, choice);
          const selected = text.includes(choice.request);
          return (
            <button
              key={choice.label}
              type="button"
              aria-pressed={selected}
              disabled={next === null}
              // 開いたときの位置。文字の欄に置くと、スマートフォンのキーボードがボタンを隠す
              autoFocus={index === 0}
              onClick={() => {
                if (next === null) return;
                setText(next);
                setError(null);
              }}
              className={`min-h-10 rounded-full border px-3.5 text-sm font-bold disabled:opacity-40 ${
                selected ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink"
              }`}
            >
              {choice.label}
            </button>
          );
        })}
      </div>
      <Field id={id} label={VOICE_REQUEST_TEXT.label} help={VOICE_REQUEST_TEXT.help}>
        <TextInput
          id={id}
          value={text}
          maxLength={VOICE_REQUEST_MAX_LENGTH}
          placeholder={VOICE_REQUEST_TEXT.placeholder}
          aria-describedby={`${id}-help`}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" variant="secondary" loading={pending}>
        {VOICE_REQUEST_TEXT.submit}
      </Button>
      <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
        {VOICE_REQUEST_TEXT.cancel}
      </Button>
    </form>
  );
}

/** あなたのAIに伝えた希望の一覧（あなたのAIの画面）。本人がいつでも消せる */
export function VoiceRequestList({ items }: { items: readonly VoiceRequestItem[] }) {
  const router = useRouter();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = items.filter((item) => !removed.has(item.id));
  if (shown.length === 0) return null;

  async function remove(id: string) {
    setRemoving(true);
    setError(null);
    try {
      await api.voiceRequests.remove(id);
      setRemoved((prev) => new Set([...prev, id]));
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : VOICE_REQUEST_TEXT.failed);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section aria-labelledby="voice-heading" className="mt-6 space-y-3">
      <h2 id="voice-heading" className="text-lg font-bold">
        {VOICE_REQUEST_TEXT.listTitle}
      </h2>
      <p className="text-sm text-muted">{VOICE_REQUEST_TEXT.listNote}</p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="glass divide-y divide-line/70 overflow-hidden rounded-[var(--radius-card)]">
        {shown.map((item) => (
          <li key={item.id} className="flex items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 break-words font-bold">{item.request}</span>
            <button
              type="button"
              aria-label={VOICE_REQUEST_TEXT.removeLabel(item.request)}
              disabled={removing}
              onClick={() => void remove(item.id)}
              className="min-h-11 shrink-0 px-2 text-sm font-bold text-muted underline disabled:opacity-50"
            >
              {VOICE_REQUEST_TEXT.remove}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

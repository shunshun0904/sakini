"use client";

import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  ACQUAINTANCE_KINDS,
  ACQUAINTANCE_KIND_LABELS,
  ACQUAINTANCE_NAME_MAX_LENGTH,
  ACQUAINTANCE_TEXT,
  acquaintanceRequestSchema,
  type AcquaintanceItem,
  type AcquaintanceKind,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceFieldset, ChoiceOption, Field, TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/format";

const NAME_INPUT_ID = "acquaintance-name";

/**
 * 知り合いを避ける（設計判断 207）。会社・団体と学校の名前を登録し、登録した名前を消す。
 * 名前は符号にして残すので、一覧には種類と登録した日だけを出す（あなたにも名前は出ない）。
 * 同じ名前を登録した人がいるかどうかは、どこにも出さない。消すのは確かめてから
 */
export function AcquaintanceSettings({
  initialItems,
  max,
}: {
  initialItems: AcquaintanceItem[];
  max: number;
}) {
  const [items, setItems] = useState(initialItems);
  const [kind, setKind] = useState<AcquaintanceKind>("workplace");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remaining = Math.max(0, max - items.length);

  async function add(event: FormEvent) {
    event.preventDefault();
    const parsed = acquaintanceRequestSchema.safeParse({ kind, name });
    if (!parsed.success) {
      setNameError(parsed.error.issues[0]?.message ?? ACQUAINTANCE_TEXT.errors.empty);
      return;
    }
    setAdding(true);
    setNameError(null);
    setError(null);
    setNotice(null);
    try {
      const { item } = await api.acquaintances.add(parsed.data);
      setItems((current) => [...current.filter((row) => row.id !== item.id), item]);
      setName("");
      setNotice(ACQUAINTANCE_TEXT.added);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : ACQUAINTANCE_TEXT.actionFailed);
    } finally {
      setAdding(false);
    }
  }

  async function remove(id: string) {
    setRemoving(id);
    setError(null);
    setNotice(null);
    try {
      await api.acquaintances.remove(id);
      setItems((current) => current.filter((item) => item.id !== id));
      setConfirming(null);
      setNotice(ACQUAINTANCE_TEXT.removed);
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_found") {
        // ほかの端末で消したなど、もうない登録は一覧から外す
        setItems((current) => current.filter((item) => item.id !== id));
        setConfirming(null);
        setNotice(ACQUAINTANCE_TEXT.removed);
      } else {
        setError(e instanceof ApiError ? e.message : ACQUAINTANCE_TEXT.actionFailed);
      }
    } finally {
      setRemoving(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="space-y-3 text-sm leading-relaxed text-muted">
        {ACQUAINTANCE_TEXT.lead.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </div>

      <div aria-live="polite" className="space-y-2">
        {notice ? <Alert tone="ok">{notice}</Alert> : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>

      <section className="space-y-3" aria-labelledby="acquaintance-form-title">
        <h2 id="acquaintance-form-title" className="text-lg font-bold">
          {ACQUAINTANCE_TEXT.formTitle}
        </h2>
        {remaining === 0 ? (
          <p className="glass rounded-[var(--radius-card)] p-5 text-sm text-muted">
            {ACQUAINTANCE_TEXT.full}
          </p>
        ) : (
          <form
            method="post"
            onSubmit={add}
            noValidate
            className="glass space-y-4 rounded-[var(--radius-card)] p-5"
          >
            <ChoiceFieldset legend={ACQUAINTANCE_TEXT.kindLegend}>
              <div className="grid grid-cols-2 gap-2">
                {ACQUAINTANCE_KINDS.map((value) => (
                  <ChoiceOption
                    key={value}
                    type="radio"
                    name="acquaintance-kind"
                    value={value}
                    label={ACQUAINTANCE_KIND_LABELS[value]}
                    checked={kind === value}
                    onChange={() => setKind(value)}
                    compact
                  />
                ))}
              </div>
            </ChoiceFieldset>
            <Field
              id={NAME_INPUT_ID}
              label={ACQUAINTANCE_TEXT.nameLabel}
              help={ACQUAINTANCE_TEXT.hint}
              error={nameError ?? undefined}
            >
              <TextInput
                id={NAME_INPUT_ID}
                value={name}
                maxLength={ACQUAINTANCE_NAME_MAX_LENGTH}
                placeholder={ACQUAINTANCE_TEXT.namePlaceholder[kind]}
                autoComplete="off"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={
                  nameError
                    ? `${NAME_INPUT_ID}-help ${NAME_INPUT_ID}-error`
                    : `${NAME_INPUT_ID}-help`
                }
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError(null);
                }}
              />
            </Field>
            <p className="text-sm text-muted">{ACQUAINTANCE_TEXT.remaining(remaining)}</p>
            <Button type="submit" loading={adding} disabled={!name.trim()}>
              {adding ? ACQUAINTANCE_TEXT.adding : ACQUAINTANCE_TEXT.add}
            </Button>
          </form>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="acquaintance-list-title">
        <h2 id="acquaintance-list-title" className="text-lg font-bold">
          {ACQUAINTANCE_TEXT.listTitle}
        </h2>
        {items.length === 0 ? (
          <p className="glass rounded-[var(--radius-card)] p-5 text-sm text-muted">
            {ACQUAINTANCE_TEXT.empty}
          </p>
        ) : (
          <ul className="glass divide-y divide-line rounded-[var(--radius-card)]">
            {items.map((item) => {
              const open = confirming === item.id;
              return (
                <li key={item.id} className="space-y-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block font-bold">{ACQUAINTANCE_KIND_LABELS[item.kind]}</span>
                      <span className="block text-xs text-muted">
                        {ACQUAINTANCE_TEXT.registeredAt(formatDate(item.createdAt))}
                      </span>
                    </span>
                    {open ? null : (
                      <button
                        type="button"
                        className="shrink-0 text-sm font-bold text-brand-strong underline disabled:opacity-50"
                        disabled={removing !== null}
                        onClick={() => setConfirming(item.id)}
                      >
                        {ACQUAINTANCE_TEXT.remove}
                      </button>
                    )}
                  </div>
                  {open ? (
                    <div className="space-y-3 rounded-2xl border border-line p-4">
                      <p className="text-sm">{ACQUAINTANCE_TEXT.removeConfirm}</p>
                      <Button
                        type="button"
                        variant="danger"
                        loading={removing === item.id}
                        onClick={() => void remove(item.id)}
                      >
                        {ACQUAINTANCE_TEXT.remove}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setConfirming(null)}>
                        {ACQUAINTANCE_TEXT.cancel}
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

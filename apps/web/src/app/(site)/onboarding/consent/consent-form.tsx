"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  ALL_AGREEMENTS,
  CONSENT_ITEMS,
  CONSENT_TEXT,
  PATHS,
  TERMS_VERSION,
  emptyAgreements,
  type ConsentItemId,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";

export function ConsentForm({
  showInvite,
  initialInviteCode,
}: {
  /** 招待コードの欄を出すか（規約の改定で同意し直すときは出さない） */
  showInvite: boolean;
  /** 招待リンクから来たときのコード */
  initialInviteCode: string;
}) {
  const router = useRouter();
  const [checked, setChecked] = useState<Record<ConsentItemId, boolean>>(emptyAgreements);
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const allChecked = Object.values(checked).every(Boolean);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!allChecked) return;
    setPending(true);
    setError(null);
    setInviteError(null);
    try {
      const code = showInvite ? inviteCode.trim() : "";
      const result = await api.consent({
        ...(code ? { inviteCode: code } : {}),
        termsVersion: TERMS_VERSION,
        agreements: ALL_AGREEMENTS,
      });
      // 同意の画面を履歴に残さない（戻る操作で、済んだ同意の画面を出さない。設計判断 175）
      router.replace(result.next);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.details?.inviteCode) {
        setInviteError(e.details.inviteCode);
      } else {
        setError(e instanceof ApiError ? e.message : "保存できませんでした。");
      }
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <ul className="space-y-3">
        {CONSENT_ITEMS.map((item) => (
          <li
            key={item.id}
            className={`rounded-2xl border p-4 transition-colors ${
              checked[item.id] ? "border-brand bg-brand-soft" : "border-line bg-surface"
            }`}
          >
            <label className="flex cursor-pointer gap-3">
              <input
                type="checkbox"
                name={item.id}
                checked={checked[item.id]}
                onChange={(e) => setChecked((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                className="mt-0.5 size-5 shrink-0 accent-[var(--color-brand)]"
              />
              <span className="font-bold">{item.summary}</span>
            </label>
            {/* 同意の文の全文と説明。チェックの切り替えに巻き込まれないよう、label の外に置く */}
            <div className="ml-8 mt-1 space-y-1 text-sm">
              {item.id === "terms" ? (
                <Link
                  href={PATHS.terms}
                  target="_blank"
                  className="inline-block text-brand-strong underline"
                >
                  利用規約を読む
                </Link>
              ) : null}
              {item.id === "privacy" ? (
                <Link
                  href={PATHS.privacy}
                  target="_blank"
                  className="inline-block text-brand-strong underline"
                >
                  プライバシーポリシーを読む
                </Link>
              ) : null}
              {item.id === "terms" ? null : (
                <details className="group text-muted">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 py-1 [&::-webkit-details-marker]:hidden">
                    {CONSENT_TEXT.more}
                    <span aria-hidden="true" className="transition-transform group-open:rotate-180">
                      ▾
                    </span>
                  </summary>
                  {item.label === item.summary ? null : (
                    <p className="mb-1 font-bold text-ink">{item.label}</p>
                  )}
                  <p>{item.description}</p>
                </details>
              )}
            </div>
          </li>
        ))}
      </ul>
      {showInvite ? (
        <Field
          id="invite-code"
          label="招待コード（お持ちの方）"
          {...(inviteError ? { error: inviteError } : {})}
        >
          <TextInput
            id="invite-code"
            name="inviteCode"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            maxLength={12}
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="例：ABCD2345"
            aria-invalid={inviteError ? true : undefined}
          />
        </Field>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" disabled={!allChecked} loading={pending}>
        {CONSENT_TEXT.submit}
      </Button>
    </form>
  );
}

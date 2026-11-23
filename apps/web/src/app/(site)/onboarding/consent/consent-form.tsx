"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import { CONSENT_ITEMS, PATHS, TERMS_VERSION, type ConsentItemId } from "@sakini/shared";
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
  const [checked, setChecked] = useState<Record<ConsentItemId, boolean>>({
    terms: false,
    privacy: false,
    ai_proxy_conversation: false,
    conversation_log_sharing: false,
    llm_data_transfer: false,
  });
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
        agreements: {
          terms: true,
          privacy: true,
          ai_proxy_conversation: true,
          conversation_log_sharing: true,
          llm_data_transfer: true,
        },
      });
      router.push(result.next);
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
    <form onSubmit={submit} className="space-y-4">
      <ul className="space-y-3">
        {CONSENT_ITEMS.map((item) => (
          <li key={item.id}>
            <label
              className={`flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors ${
                checked[item.id] ? "border-brand bg-brand-soft" : "border-line bg-surface"
              }`}
            >
              <input
                type="checkbox"
                name={item.id}
                checked={checked[item.id]}
                onChange={(e) => setChecked((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                className="mt-1 size-5 shrink-0 accent-[var(--color-brand)]"
              />
              <span>
                <span className="block font-bold">{item.label}</span>
                <span className="mt-1 block text-sm text-muted">{item.description}</span>
                {item.id === "terms" ? (
                  <Link
                    href={PATHS.terms}
                    target="_blank"
                    className="mt-1 inline-block text-sm text-brand-strong underline"
                  >
                    利用規約を読む
                  </Link>
                ) : null}
                {item.id === "privacy" ? (
                  <Link
                    href={PATHS.privacy}
                    target="_blank"
                    className="mt-1 inline-block text-sm text-brand-strong underline"
                  >
                    プライバシーポリシーを読む
                  </Link>
                ) : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {showInvite ? (
        <Field
          id="invite-code"
          label="招待コード（お持ちの方）"
          help={
            initialInviteCode
              ? "友だちからの招待リンクで開いたので、入れてあります。"
              : "友だちから招待コードを聞いている方は入れてください。"
          }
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
        同意して次へ
      </Button>
    </form>
  );
}

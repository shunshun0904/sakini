"use client";

import { useState, type FormEvent } from "react";
import {
  EMAIL_REGISTRATION_TEXT,
  emailChangeRequestSchema,
  emailRegistrationErrorText,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * メールアドレスの登録の入力欄（設計判断 211）。仕組みはメールアドレスの変更と同じ（Supabase の Auth）で、
 * 入れたメールアドレスに確認のメールが届き、ボタンを押すと登録が済む
 */
export function EmailRegistration({
  pendingEmail,
}: {
  /** 確認を待っているメールアドレス（Supabase の user.new_email） */
  pendingEmail: string | null;
}) {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = emailChangeRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "メールアドレスの形式が正しくありません");
      return;
    }
    setPending(true);
    setError(null);
    const { error: updateError } = await getSupabaseBrowserClient().auth.updateUser({
      email: parsed.data.email,
    });
    setPending(false);
    if (updateError) {
      setError(emailRegistrationErrorText(updateError));
      return;
    }
    setSentTo(parsed.data.email);
    setEmail("");
  }

  const waiting = sentTo ?? pendingEmail;
  return (
    <div className="space-y-3">
      {sentTo ? <Alert tone="ok">{EMAIL_REGISTRATION_TEXT.sent(sentTo)}</Alert> : null}
      {!sentTo && waiting ? (
        <Alert tone="info">{EMAIL_REGISTRATION_TEXT.pending(waiting)}</Alert>
      ) : null}
      <form method="post" onSubmit={submit} className="space-y-3" noValidate>
        <Field
          id="registration-email"
          label={EMAIL_REGISTRATION_TEXT.label}
          help={EMAIL_REGISTRATION_TEXT.help}
        >
          <TextInput
            id="registration-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Button type="submit" loading={pending} disabled={!email.trim()}>
          {EMAIL_REGISTRATION_TEXT.submit}
        </Button>
      </form>
    </div>
  );
}

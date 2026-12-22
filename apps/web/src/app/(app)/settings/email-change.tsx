"use client";

import { useState, type FormEvent } from "react";
import { EMAIL_CHANGE_TEXT, emailChangeErrorText, emailChangeRequestSchema } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/field";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { SignOutForm } from "@/components/sign-out-form";

/**
 * メールアドレスの変更（設計判断 82）。新しいメールアドレスに確認のメールを送る（Supabase の Auth）。
 * メールのボタンを押すと変わり、前のメールアドレスにお知らせが届く。確かめるまでは今のメールアドレスのまま。
 * 15分以内にログインしていない人には、先にログインし直してもらう（DB でも断る。設計判断 238）
 */
export function EmailChange({
  currentEmail,
  pendingEmail,
}: {
  currentEmail: string | null;
  /** 確認を待っている新しいメールアドレス（Supabase の user.new_email） */
  pendingEmail: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [relogin, setRelogin] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = emailChangeRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "メールアドレスの形式が正しくありません");
      return;
    }
    if (parsed.data.email === currentEmail?.toLowerCase()) {
      setError(EMAIL_CHANGE_TEXT.same);
      return;
    }
    setPending(true);
    setError(null);
    const supabase = getSupabaseBrowserClient();
    const recent = await supabase.rpc("has_recent_login");
    if (recent.data === false) {
      setPending(false);
      setRelogin(true);
      return;
    }
    const { error: updateError } = await supabase.auth.updateUser({ email: parsed.data.email });
    setPending(false);
    if (updateError) {
      setError(emailChangeErrorText(updateError));
      return;
    }
    setSentTo(parsed.data.email);
    setEmail("");
    setOpen(false);
  }

  const waiting = sentTo ?? pendingEmail;
  return (
    <div className="space-y-3">
      {sentTo ? <Alert tone="ok">{EMAIL_CHANGE_TEXT.sent(sentTo)}</Alert> : null}
      {!sentTo && waiting ? <Alert tone="info">{EMAIL_CHANGE_TEXT.pending(waiting)}</Alert> : null}
      {relogin ? (
        <SignOutForm action="/auth/signout?next=settings" className="space-y-3">
          <Alert tone="info">{EMAIL_CHANGE_TEXT.relogin}</Alert>
          <Button type="submit">{EMAIL_CHANGE_TEXT.reloginSubmit}</Button>
        </SignOutForm>
      ) : open ? (
        <form
          method="post"
          onSubmit={submit}
          className="space-y-3 rounded-2xl border border-line p-4"
          noValidate
        >
          <Field id="new-email" label={EMAIL_CHANGE_TEXT.label} help={EMAIL_CHANGE_TEXT.help}>
            <TextInput
              id="new-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button type="submit" loading={pending} disabled={!email.trim()}>
            {EMAIL_CHANGE_TEXT.submit}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            やめる
          </Button>
        </form>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          メールアドレスを変更する
        </Button>
      )}
    </div>
  );
}

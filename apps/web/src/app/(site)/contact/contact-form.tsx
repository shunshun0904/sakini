"use client";

import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import { CONTACT_CATEGORIES, type ContactRequest } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Select, TextArea, TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";

export function ContactForm({ defaultEmail }: { defaultEmail: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState(defaultEmail);
  const [category, setCategory] = useState<ContactRequest["category"] | "">("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!category) return;
    setPending(true);
    setError(null);
    setErrors({});
    try {
      await api.contact({ name: name || undefined, email, category, message });
      setSent(true);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setErrors(e.details ?? {});
      } else {
        setError("送信できませんでした。");
      }
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    return (
      <Alert tone="ok" title="送信しました">
        お問い合わせありがとうございます。内容を確認のうえ、メールで返信します。お返事までお時間をいただくことがあります。
      </Alert>
    );
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-5">
      <Field id="category" label="お問い合わせの種類" error={errors.category} required>
        <Select
          id="category"
          value={category}
          onChange={(e) => setCategory(e.target.value as ContactRequest["category"])}
          required
        >
          <option value="" disabled>
            選んでください
          </option>
          {CONTACT_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="name" label="お名前" error={errors.name}>
        <TextInput
          id="name"
          value={name}
          maxLength={50}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field id="email" label="返信先のメールアドレス" error={errors.email} required>
        <TextInput
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </Field>
      <Field id="message" label="内容" help="10〜2000文字" error={errors.message} required>
        <TextArea
          id="message"
          value={message}
          minLength={10}
          maxLength={2000}
          rows={8}
          onChange={(e) => setMessage(e.target.value)}
          required
        />
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" loading={pending} disabled={!category}>
        送信する
      </Button>
    </form>
  );
}

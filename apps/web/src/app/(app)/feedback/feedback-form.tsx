"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import { FEEDBACK_CATEGORIES, PATHS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Select, TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

type Category = (typeof FEEDBACK_CATEGORIES)[number]["value"];

export function FeedbackForm() {
  const [category, setCategory] = useState<Category | "">("");
  const [body, setBody] = useState("");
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
      await api.sendFeedback({ source: "home", category, body });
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
      <div className="space-y-4">
        <Alert tone="ok" title="送信しました">
          ご意見ありがとうございます。運営が読み、これからの改善に使います。
        </Alert>
        <Link href={PATHS.home} className="block font-bold text-brand-strong underline">
          ホームへ戻る
        </Link>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-5">
      <Field id="category" label="ご意見の種類" error={errors.category} required>
        <Select
          id="category"
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
          required
        >
          <option value="" disabled>
            選んでください
          </option>
          {FEEDBACK_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="body" label="内容" help="5〜1000文字" error={errors.body} required>
        <TextArea
          id="body"
          value={body}
          minLength={5}
          maxLength={1000}
          rows={6}
          onChange={(e) => setBody(e.target.value)}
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

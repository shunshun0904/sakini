"use client";

import { useId, useState } from "react";
import { ApiError } from "@sakini/api-client";
import { AI_REPORT_CATEGORIES, type AiReportCategory, type AiReportTarget } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceFieldset, ChoiceOption, Field, TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

/**
 * AI が作った内容の報告（設計判断 74。Google Play の AI 生成コンテンツのポリシー）。
 * AIどうしの会話・お相手の自己紹介・あなたのAIの設定とサンプル会話・AIとの会話の返事の下に置く。
 * 報告は運営だけが読み、不適切な内容の検出や AI の指示を直すのに使う。label は開くボタンの文言
 */
export function AiReport({
  target,
  label = "AI の内容を報告する",
}: {
  target: AiReportTarget;
  label?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<AiReportCategory | null>(null);
  const [detail, setDetail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    if (category === null) return;
    setPending(true);
    setError(null);
    try {
      const text = detail.trim();
      await api.reportAiContent({ ...target, category, ...(text ? { detail: text } : {}) });
      setDone(true);
      setOpen(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "送信できませんでした。");
    } finally {
      setPending(false);
    }
  }

  // 右寄せの欄（AIとの会話の、自分の AI の返事の下）に置いても、開いた中身は左から読めるようにする
  if (done) {
    return (
      <div className="text-left">
        <Alert tone="ok">報告を受け付けました。運営が確認し、AI の改善に使います。</Alert>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" className="text-xs text-muted underline" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="space-y-3 rounded-2xl border border-line p-4 text-left">
      <ChoiceFieldset
        legend="AI の内容を報告する理由"
        help="不快な内容や、事実と違う内容を知らせてください。運営だけが確認します。"
        required
      >
        {AI_REPORT_CATEGORIES.map((c) => (
          <ChoiceOption
            key={c.value}
            type="radio"
            name={`${id}-category`}
            value={c.value}
            label={c.label}
            checked={category === c.value}
            onChange={() => setCategory(c.value)}
          />
        ))}
      </ChoiceFieldset>
      <Field id={`${id}-detail`} label="くわしい内容" help="任意です。">
        <TextArea
          id={`${id}-detail`}
          value={detail}
          maxLength={1000}
          onChange={(e) => setDetail(e.target.value)}
        />
      </Field>
      <Button
        type="button"
        variant="danger"
        loading={pending}
        disabled={category === null}
        onClick={submit}
      >
        報告する
      </Button>
      <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
        やめる
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

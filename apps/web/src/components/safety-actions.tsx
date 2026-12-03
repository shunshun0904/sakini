"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ApiError } from "@sakini/api-client";
import {
  REPORT_CATEGORIES,
  SAFETY_TEXT,
  reportNeedsReason,
  type ReportCategory,
  type SafetyContext,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceFieldset, ChoiceOption, Field, TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";

type Mode = "idle" | "report" | "block";

/**
 * 通報とブロック（提案の画面・メッセージの画面・さがすの一覧で共通）。
 * 通報は種類を選び、くわしい内容は任意（「その他」のときは必須。設計判断 75）。
 * ブロックすると成立中のマッチは終了し、以後この相手とはペアになりません（さがすでは、お互いの一覧からも消える。
 * 設計判断 181）。終了したマッチでも、受け付けた旨の表示を残すため、画面からは外さずに canBlock で切り替える。
 */
export function SafetyActions({
  counterpartId,
  counterpartName,
  matchId,
  canBlock = true,
  context = "match",
  onDone,
  leading,
}: {
  counterpartId: string;
  counterpartName: string;
  matchId?: string;
  /** false のときは通報だけを出す（終了したマッチなど） */
  canBlock?: boolean;
  /** 出す場所（文言を出し分ける）。match：提案と本マッチング、discover：さがすの一覧 */
  context?: SafetyContext;
  /** 通報・ブロックのあと（渡さなければ、画面を読み直す）。blocked はブロックしたか */
  onDone?: (result: { blocked: boolean }) => void;
  /** 「通報する」の前に並べる操作（さがすの「非表示にする」） */
  leading?: ReactNode;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("idle");
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [reason, setReason] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const reasonRequired = category !== null && reportNeedsReason(category);
  const canSubmit = category !== null && (!reasonRequired || reason.trim().length > 0);

  function finish(blocked: boolean) {
    setMode("idle");
    if (onDone) onDone({ blocked });
    else router.refresh();
  }

  async function submitReport() {
    if (category === null) return;
    setPending(true);
    setError(null);
    try {
      const detail = reason.trim();
      const block = canBlock && alsoBlock;
      await api.report({
        reportedId: counterpartId,
        ...(matchId ? { matchId } : {}),
        category,
        ...(detail ? { reason: detail } : {}),
        block,
      });
      setDone(block ? SAFETY_TEXT.reportedAndBlocked : SAFETY_TEXT.reported);
      finish(block);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : SAFETY_TEXT.reportFailed);
    } finally {
      setPending(false);
    }
  }

  async function submitBlock() {
    setPending(true);
    setError(null);
    try {
      await api.block({ blockedId: counterpartId });
      setDone(SAFETY_TEXT.blocked);
      finish(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : SAFETY_TEXT.blockFailed);
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-2">
        <Alert tone="ok">{done}</Alert>
        {leading ? <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">{leading}</div> : null}
      </div>
    );
  }

  return (
    <section className="space-y-3" aria-label="通報とブロック">
      {mode === "idle" ? (
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {leading}
          <button type="button" className="text-muted underline" onClick={() => setMode("report")}>
            {SAFETY_TEXT.report}
          </button>
          {canBlock ? (
            <button type="button" className="text-muted underline" onClick={() => setMode("block")}>
              {SAFETY_TEXT.block}
            </button>
          ) : null}
        </div>
      ) : null}

      {mode === "report" ? (
        <div className="space-y-3 rounded-2xl border border-line p-4">
          <ChoiceFieldset
            legend={SAFETY_TEXT.reportLegend(counterpartName)}
            help={SAFETY_TEXT.reportHelp}
            required
          >
            {REPORT_CATEGORIES.map((c) => (
              <ChoiceOption
                key={c.value}
                type="radio"
                name="report-category"
                value={c.value}
                label={c.label}
                checked={category === c.value}
                onChange={() => setCategory(c.value)}
              />
            ))}
          </ChoiceFieldset>
          <Field
            id="report-reason"
            label="くわしい内容"
            help={
              reasonRequired
                ? "「その他」のときは、どんなことがあったかを書いてください。"
                : "任意です。どんなことがあったかを書くと、運営が確かめやすくなります。"
            }
            required={reasonRequired}
          >
            <TextArea
              id="report-reason"
              value={reason}
              maxLength={2000}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {canBlock ? (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-[var(--color-brand)]"
                checked={alsoBlock}
                onChange={(e) => setAlsoBlock(e.target.checked)}
              />
              <span>{SAFETY_TEXT.alsoBlock[context]}</span>
            </label>
          ) : null}
          <Button
            type="button"
            variant="danger"
            loading={pending}
            disabled={!canSubmit}
            onClick={submitReport}
          >
            {SAFETY_TEXT.report}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
            {SAFETY_TEXT.cancel}
          </Button>
        </div>
      ) : null}

      {mode === "block" ? (
        <div className="space-y-3 rounded-2xl border border-line p-4">
          <p className="text-sm">{SAFETY_TEXT.blockConfirm[context](counterpartName)}</p>
          <Button type="button" variant="danger" loading={pending} onClick={submitBlock}>
            {SAFETY_TEXT.block}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
            {SAFETY_TEXT.cancel}
          </Button>
        </div>
      ) : null}

      {error ? <Alert tone="danger">{error}</Alert> : null}
    </section>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ApiError } from "@sakini/api-client";
import {
  PATHS,
  WITHDRAWAL_CHOICE_TEXT,
  WITHDRAWAL_REASONS,
  needsWithdrawalChoice,
  type MembershipProvider,
  type WithdrawalChoice,
  type WithdrawalReason,
  type WithdrawalRefundNotice,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextArea } from "@/components/ui/field";
import { api } from "@/lib/api-client";
import { GOOGLE_PLAY_SUBSCRIPTIONS_URL } from "@/lib/membership-text";

type Step = "closed" | "choose" | "confirm";

/** 選ぶ画面の3つの選択肢は、同じ大きさ・同じ見た目で並べる（どれかを目立たせない。設計判断 125） */
const OPTION_CLASS =
  "glass flex min-h-24 w-full flex-col items-start justify-center gap-1 rounded-[var(--radius-card)] px-5 py-4 text-left transition-colors hover:border-brand disabled:cursor-not-allowed disabled:opacity-50";

/** 選ばれたものを数える（利用者と結び付けない）。数えられなくても、選んだ操作は止めない */
function recordChoice(choice: WithdrawalChoice): Promise<void> {
  return api.recordWithdrawalChoice({ choice }).then(
    () => undefined,
    () => undefined,
  );
}

function OptionBody({ choice, note }: { choice: WithdrawalChoice; note?: string }) {
  const text = WITHDRAWAL_CHOICE_TEXT.options[choice];
  return (
    <>
      <span className="font-bold">{text.label}</span>
      <span className="text-sm text-muted">{text.description}</span>
      {note ? <span className="text-sm text-muted">{note}</span> : null}
    </>
  );
}

/**
 * 退会（設定の一番下）。「退会の手続きへ」を押すと、まず「お相手探しをお休みする」「有料会員だけやめる」「退会する」を
 * 選ぶ1画面を出し、「退会する」を選ぶといつもの確認へ進む（設計判断 125）。お休みも有料会員だけやめるも使えない人には、
 * 選ぶ画面を出さずに確認へ進む
 */
export function DeleteAccount({
  options,
  membership,
  refund = null,
}: {
  /** 選ぶ画面に並べる選択肢（withdrawalOptions の結果） */
  options: WithdrawalChoice[];
  /** 解約できる有料会員の申し込みの手段（有料会員だけやめるの行き先を決める） */
  membership: MembershipProvider | null;
  /** 3・6・12か月のプランの期間の途中なら、返金の目安と請求の仕方（withdrawalRefundNotice の結果。設計判断 133） */
  refund?: WithdrawalRefundNotice | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("closed");
  const [notice, setNotice] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<WithdrawalChoice | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reasons, setReasons] = useState<WithdrawalReason[]>([]);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function start() {
    setNotice(null);
    setChoiceError(null);
    setStep(needsWithdrawalChoice(options) ? "choose" : "confirm");
  }

  async function pause() {
    setChoosing("pause");
    setChoiceError(null);
    try {
      await api.updateSettings({ agentPaused: true });
      void recordChoice("pause");
      setNotice(WITHDRAWAL_CHOICE_TEXT.paused);
      setStep("closed");
      router.refresh();
    } catch (e) {
      setChoiceError(e instanceof ApiError ? e.message : "お休みにできませんでした。");
    } finally {
      setChoosing(null);
    }
  }

  async function openPortal() {
    setChoosing("end_membership");
    setChoiceError(null);
    try {
      const [, { url }] = await Promise.all([recordChoice("end_membership"), api.billing.portal()]);
      window.location.assign(url);
    } catch (e) {
      setChoiceError(
        e instanceof ApiError ? e.message : "画面を開けませんでした。もう一度お試しください。",
      );
      setChoosing(null);
    }
  }

  function chooseWithdraw() {
    void recordChoice("withdraw");
    setStep("confirm");
  }

  async function submit() {
    if (!acknowledged) return;
    setPending(true);
    setError(null);
    try {
      await api.deleteAccount({
        acknowledged: true,
        ...(reasons.length > 0 ? { reasons } : {}),
        ...(comment.trim() ? { comment } : {}),
      });
      router.replace("/");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "退会の手続きができませんでした。");
      setPending(false);
    }
  }

  if (step === "closed") {
    return (
      <div className="space-y-3">
        {notice ? <Alert tone="ok">{notice}</Alert> : null}
        <Button type="button" variant="ghost" onClick={start}>
          退会の手続きへ
        </Button>
      </div>
    );
  }

  if (step === "choose") {
    const busy = choosing !== null;
    const items: Record<WithdrawalChoice, ReactNode> = {
      pause: (
        <button type="button" className={OPTION_CLASS} disabled={busy} onClick={pause}>
          <OptionBody choice="pause" />
        </button>
      ),
      end_membership:
        membership === "google_play" ? (
          // Google Play で申し込んだ人は、Google Play の定期購入の画面で解約する（設計判断 106）
          <a
            href={GOOGLE_PLAY_SUBSCRIPTIONS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={OPTION_CLASS}
            onClick={() => void recordChoice("end_membership")}
          >
            <OptionBody
              choice="end_membership"
              note={WITHDRAWAL_CHOICE_TEXT.membership.googlePlay}
            />
          </a>
        ) : (
          <button type="button" className={OPTION_CLASS} disabled={busy} onClick={openPortal}>
            <OptionBody choice="end_membership" note={WITHDRAWAL_CHOICE_TEXT.membership.stripe} />
          </button>
        ),
      withdraw: (
        <button type="button" className={OPTION_CLASS} disabled={busy} onClick={chooseWithdraw}>
          <OptionBody choice="withdraw" />
        </button>
      ),
    };
    return (
      <Card className="space-y-4">
        <div className="space-y-1">
          <h3 id="withdrawal-choice" className="text-lg font-bold">
            {WITHDRAWAL_CHOICE_TEXT.title}
          </h3>
          <p className="text-sm text-muted">{WITHDRAWAL_CHOICE_TEXT.lead}</p>
        </div>
        <ul className="space-y-3" aria-labelledby="withdrawal-choice">
          {options.map((choice) => (
            <li key={choice}>{items[choice]}</li>
          ))}
        </ul>
        {choiceError ? <Alert tone="danger">{choiceError}</Alert> : null}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep("closed")}>
          {WITHDRAWAL_CHOICE_TEXT.cancel}
        </Button>
      </Card>
    );
  }

  return (
    <Card className="space-y-4 border-danger/40">
      <p className="font-bold">退会すると、次の情報を削除し、ログインできなくなります。</p>
      <ul className="list-disc pl-5 text-sm">
        <li>プロフィールと質問票の回答</li>
        <li>あなたのAI（自己紹介と話し方の設定）</li>
        <li>プロフィール写真</li>
      </ul>
      <p className="text-sm text-muted">
        年齢確認の審査記録（書類の種類・審査日時）は、法令への対応のため残ります。書類の画像は残りません。
      </p>
      {refund ? (
        <Alert title={refund.title}>
          <p>{refund.text}</p>
          <p className="mt-1">
            <Link href={PATHS.contact} className="underline">
              お問い合わせフォーム
            </Link>
          </p>
        </Alert>
      ) : null}
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          className="mt-1 size-5 accent-[var(--color-danger)]"
        />
        <span className="text-sm">退会すると元に戻せないことを理解しました</span>
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-bold">よければ、退会の理由を教えてください（任意）</legend>
        <p className="text-xs text-muted">
          あなたと結び付けずに残し、Sakini をよくするのに使います。
        </p>
        <div className="grid gap-1.5">
          {WITHDRAWAL_REASONS.map((r) => (
            <label key={r.value} className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={reasons.includes(r.value)}
                onChange={(e) =>
                  setReasons((prev) =>
                    e.target.checked ? [...prev, r.value] : prev.filter((v) => v !== r.value),
                  )
                }
                className="size-5 accent-[var(--color-brand)]"
              />
              {r.label}
            </label>
          ))}
        </div>
        <TextArea
          aria-label="ひとこと（任意）"
          placeholder="ひとこと（任意。500文字まで）"
          value={comment}
          maxLength={500}
          rows={3}
          onChange={(e) => setComment(e.target.value)}
        />
        <p className="text-xs text-muted">
          ご意見への返信が必要なときは、退会の前に
          <Link href={PATHS.contact} className="underline">
            お問い合わせ
          </Link>
          からどうぞ。
        </p>
      </fieldset>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button
        type="button"
        variant="danger"
        disabled={!acknowledged}
        loading={pending}
        onClick={submit}
      >
        退会する
      </Button>
      <Button type="button" variant="ghost" onClick={() => setStep("closed")}>
        やめる
      </Button>
    </Card>
  );
}

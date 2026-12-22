"use client";

import { useState } from "react";
import {
  REFERRAL_BENEFITS,
  referralPhaseNote,
  referralShareText,
  type ReferralRewardKind,
  type ReferralSummary,
  type ServicePhase,
} from "@sakini/shared";
import { HelpLink } from "@/components/help-link";
import { Phrases } from "@/components/phrases";
import { Button } from "@/components/ui/button";

/**
 * 「友だちを招待」：招待リンクのコピーと共有、紹介と特典の状況。マイページのほか、事前登録の間のホームと、
 * 年齢確認の審査を待つ画面にも出す（設計判断 143）
 */
export function InviteCard({
  summary,
  myKind,
  aiBonusUntilLabel,
  phase,
  lead,
}: {
  summary: ReferralSummary;
  /** 自分が受け取る特典の種類（女性は毎晩の自動のAIマッチングが2倍、それ以外は1か月無料） */
  myKind: ReferralRewardKind;
  aiBonusUntilLabel: string | null;
  /** サービスの段階（β版までは特典の使い方の補足を出す） */
  phase: ServicePhase;
  /** 置いた場面に合わせて、説明の前に添える一言 */
  lead?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = referralShareText(summary.url);

  async function copy() {
    setError(null);
    try {
      await navigator.clipboard.writeText(summary.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("コピーできませんでした。招待コードを伝えてください。");
    }
  }

  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text });
        return;
      } catch {
        // 共有をやめたときは何もしない
        return;
      }
    }
    await copy();
  }

  const benefit = REFERRAL_BENEFITS[myKind];
  const phaseNote = referralPhaseNote(myKind, phase);
  return (
    <section aria-labelledby="invite" className="glass space-y-4 rounded-[var(--radius-card)] p-5">
      <div>
        <h2 id="invite" className="font-bold">
          友だちを招待
        </h2>
        {lead ? <p className="mt-1 text-sm font-bold">{lead}</p> : null}
        <p className="mt-1 text-sm text-muted">
          友だちの年齢確認が済むと、2人に特典があります。
          <HelpLink to="invite" label="友だちの招待" className="ml-1" />
        </p>
        {phaseNote ? <p className="mt-2 text-sm font-bold text-brand-strong">{phaseNote}</p> : null}
      </div>

      <div className="rounded-2xl bg-canvas px-4 py-3 text-center">
        <p className="text-xs text-muted">あなたの招待コード</p>
        <p className="mt-0.5 text-2xl font-extrabold tracking-[0.2em]">{summary.code}</p>
      </div>

      {/*
        2つのボタンは、文字が1行に入るときだけ横に並べ、入らなければ縦に積む（設計判断 186）。
        ・min-w-fit：主のボタン（sheen）は overflow: hidden のため、そのままでは文字より細く縮んで切れる
        ・span で包む：文字列のまま渡すとボタンが区切り（<wbr>）を入れ、ブラウザによっては nowrap でも
          ボタンの中で改行して、横に並んだままになる
      */}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={copy}
          className="min-w-fit flex-1 whitespace-nowrap"
        >
          <span>{copied ? "コピーしました" : "リンクをコピー"}</span>
        </Button>
        <Button type="button" onClick={share} className="min-w-fit flex-1 whitespace-nowrap">
          <span>友だちに送る</span>
        </Button>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <dl className="divide-y divide-line rounded-2xl border border-line text-sm">
        <div className="flex justify-between gap-3 px-4 py-2.5">
          <dt className="shrink-0 text-muted">あなたの特典</dt>
          <dd className="text-right font-bold">
            <Phrases text={benefit.title} />
          </dd>
        </div>
        <div className="flex justify-between gap-3 px-4 py-2.5">
          <dt className="shrink-0 text-muted">登録した友だち</dt>
          <dd className="text-right">
            <span className="font-bold">{summary.invited.qualified}人</span>
            {summary.invited.pending > 0 ? (
              <span className="block text-xs text-muted">
                ほかに{summary.invited.pending}人が手続き中
              </span>
            ) : null}
          </dd>
        </div>
        <div className="flex justify-between gap-3 px-4 py-2.5">
          <dt className="shrink-0 text-muted">今月の特典</dt>
          <dd className="text-right">
            {summary.rewardedThisMonth}/{summary.monthlyLimit}人分
          </dd>
        </div>
        {summary.freeMonths.pending > 0 ? (
          <div className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="shrink-0 text-muted">1か月無料</dt>
            <dd className="text-right">
              <span className="font-bold">{summary.freeMonths.pending}か月分</span>
              <Phrases
                className="block text-xs text-muted"
                text={
                  phase === "live"
                    ? "有料会員の申し込みで使われます"
                    : "正式公開の後、有料会員の申し込みで使われます"
                }
              />
            </dd>
          </div>
        ) : null}
        {summary.freeMonths.applied > 0 ? (
          <div className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="shrink-0 text-muted">使った1か月無料</dt>
            <dd className="text-right">{summary.freeMonths.applied}か月分</dd>
          </div>
        ) : null}
        {aiBonusUntilLabel ? (
          <div className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="shrink-0 text-muted">AIマッチングが2倍</dt>
            <dd className="text-right font-bold">
              <Phrases
                text={
                  phase === "prelaunch" ? "β版の公開の日から数えます" : `${aiBonusUntilLabel}まで`
                }
              />
            </dd>
          </div>
        ) : null}
      </dl>
      <p className="text-xs text-muted">SNSに載せるときは、特典があることを書いてください。</p>
    </section>
  );
}

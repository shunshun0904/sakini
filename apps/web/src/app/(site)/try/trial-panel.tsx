"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { PATHS, agentGreeting } from "@sakini/shared";
import { AgentAvatar } from "@/components/agent-avatar";
import { ConversationLog } from "@/components/conversation-log";
import { Phrases } from "@/components/phrases";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  TRIAL_QUESTIONS,
  TRIAL_TEXT,
  trialResult,
  trialSeed,
  type TrialAnswers,
} from "@/lib/trial";

// シェアの画像を描く部品は、押したときだけ読み込む（最初の表示を重くしない）
const ShareCardDialog = dynamic(() =>
  import("@/components/share-card-dialog").then((m) => m.ShareCardDialog),
);

/** 1問ずつ答えると、あなたのAIの話し方と会話の見本を出す */
export function TrialPanel({ signUpLabel }: { signUpLabel: string }) {
  const [answers, setAnswers] = useState<TrialAnswers>({});
  const [index, setIndex] = useState(0);
  const [sharing, setSharing] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const movedRef = useRef(false);

  // 次の質問・結果に進んだら、見出しへ移る（読み上げと、画面の上への移動）
  useEffect(() => {
    if (!movedRef.current) return;
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [index]);

  const move = (next: number) => {
    movedRef.current = true;
    setIndex(next);
  };

  const question = TRIAL_QUESTIONS[index];
  if (question) {
    return (
      <div className="space-y-4">
        {index === 0 ? <p className="text-sm text-muted">{TRIAL_TEXT.lead}</p> : null}
        <div className="flex items-center gap-3">
          <div
            role="progressbar"
            aria-label="進み具合"
            aria-valuemin={0}
            aria-valuemax={TRIAL_QUESTIONS.length}
            aria-valuenow={index}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-line"
          >
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-glow-1),var(--color-glow-2))] transition-[width] duration-300"
              style={{ width: `${(index / TRIAL_QUESTIONS.length) * 100}%` }}
            />
          </div>
          <p className="text-xs font-bold text-muted">
            {index + 1} / {TRIAL_QUESTIONS.length}
          </p>
        </div>
        <Card key={question.id} className="animate-rise space-y-4">
          <h2 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
            <Phrases text={question.label} />
          </h2>
          <ul className="grid gap-2">
            {question.options.map((option) => {
              const selected = answers[question.id] === option.value;
              return (
                <li key={option.value}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setAnswers((prev) => ({ ...prev, [question.id]: option.value }));
                      move(index + 1);
                    }}
                    className={`min-h-12 w-full rounded-2xl border px-4 py-2 text-left font-bold transition-colors hover:border-brand active:scale-[0.99] ${
                      selected ? "border-brand bg-brand-soft" : "border-line bg-surface"
                    }`}
                  >
                    {option.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        {index > 0 ? (
          <Button type="button" variant="ghost" onClick={() => move(index - 1)}>
            前の質問に戻る
          </Button>
        ) : null}
        <p className="text-xs text-muted">{TRIAL_TEXT.privacy}</p>
      </div>
    );
  }

  const result = trialResult(answers);
  if (!result) return null;
  return (
    <div className="space-y-6">
      <section className="space-y-3 text-center">
        <p className="text-sm font-bold text-brand-strong">あなたのAIの話し方は</p>
        <h2 ref={headingRef} tabIndex={-1} className="text-2xl font-bold outline-none">
          <Phrases text={result.name} />
        </h2>
        <AgentAvatar
          seed={trialSeed(answers)}
          style={result.style}
          size={128}
          className="mx-auto animate-pop"
        />
        <p className="glass mx-auto w-fit max-w-full rounded-3xl px-5 py-3 text-sm">
          {agentGreeting(result.style)}
        </p>
        <ul className="flex flex-wrap justify-center gap-2 text-xs font-bold">
          {result.styleLabels.map((label) => (
            <li key={label} className="rounded-full bg-brand-soft px-3 py-1 text-brand-strong">
              {label}
            </li>
          ))}
        </ul>
      </section>

      <Card className="space-y-4">
        <h3 className="font-bold">会話の見本</h3>
        <ConversationLog
          messages={result.messages.map((m, i) => ({ ...m, turn: i + 1 }))}
          mySide="a"
          labels={{ a: "あなたのAI", b: "お相手のAI（見本）" }}
          animated
        />
        <p className="text-xs text-muted">{TRIAL_TEXT.note}</p>
      </Card>

      <div className="space-y-3">
        <ButtonLink href={PATHS.login}>{signUpLabel}</ButtonLink>
        <Button type="button" variant="secondary" onClick={() => setSharing(true)}>
          結果をシェアする
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setAnswers({});
            move(0);
          }}
        >
          もう一度試す
        </Button>
      </div>

      {sharing ? (
        <ShareCardDialog
          kind="trial"
          trialName={result.name}
          nickname={null}
          counterpartName="お相手のAI"
          messages={result.messages}
          styleLabels={result.styleLabels}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </div>
  );
}

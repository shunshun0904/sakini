"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "@sakini/api-client";
import {
  BACKDROP_BUBBLE_SPOTS,
  BACKDROP_NOTE,
  QUESTIONNAIRE,
  QUESTION_FLOW,
  QUESTION_HELP,
  SELF_INTRO_DRAFT_HINT,
  advancesOnSelect,
  aiUnderstanding,
  answerSchema,
  backdropNames,
  flowProgress,
  flowReaction,
  flowRemainingText,
  isEmptyAnswer,
  matchingCountText,
  selfIntroDraft,
  type AnswerValue,
  type Answers,
  type FlowReaction,
  type Question,
} from "@sakini/shared";
import { AiOrb } from "@/components/ai-orb";
import { HelpLink } from "@/components/help-link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { QuestionInput } from "./question-input";

/** 選んでから次へ進むまでの間（選んだものが見えるように） */
const ADVANCE_DELAY_MS = 350;
/** 条件に合う人数を聞く段（希望条件を答え終えた、価値観の段から） */
const COUNT_FROM_STEP = 2;

/** 1問分を画面上で検証する（サーバーでも同じスキーマで検証する） */
function validate(question: Question, value: AnswerValue | undefined): string | null {
  if (isEmptyAnswer(value)) return question.required ? "回答してください" : null;
  const result = answerSchema(question).safeParse(value);
  return result.success ? null : (result.error.issues[0]?.message ?? "回答を確認してください");
}

/** 空のまま進んだ任意の設問は、空を送って消す（前に答えていた分も消える） */
function emptyFor(question: Question): AnswerValue {
  return question.type === "text" ? "" : [];
}

/**
 * 何問目を開いたかを計測する（GA4 を読み込んでいるときだけ。答えの中身は送らない。設計判断 136）
 */
function trackQuestion(number: number, stepId: string) {
  window.gtag?.("event", "questionnaire_question", {
    question_number: number,
    questionnaire_step: stepId,
  });
}

/** 変わることのない値の購読（ブラウザで描いているかだけを知るため） */
const subscribeNothing = () => () => undefined;

/** 場所と大きさを決めた、幅390の画面（狭い画面では、幅に合わせて玉を小さくする） */
const DESIGN_WIDTH = 390;

/**
 * 背景のシャボン玉（架空の人物の写真を円い玉に入れ、ゆっくり浮かべる。オーナーの判断。設計判断 136・173）。
 * 場所・大きさ・動きはアプリと同じ（@sakini/shared の BACKDROP_BUBBLE_SPOTS）。写真が足りなければ、写真のない玉にする。
 * 広い画面では、文字の列のまわりに置く（幅 560px までの枠の中）。玉の見た目と動きは globals.css の .question-bubble。
 * 写真の上の文字には、globals.css で地の色のふちを付ける（[data-question-backdrop] がある間だけ）。
 * ページの移り変わりの動き（transform）の影響を受けないよう、body の直下に置く（サーバーでは描かない）
 */
function Bubbles({ names }: { names: readonly string[] }) {
  const inBrowser = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  if (!inBrowser || names.length === 0) return null;
  return createPortal(
    <div aria-hidden="true" data-question-backdrop="" className="question-bubbles">
      <div className="relative mx-auto h-full max-w-[560px]">
        {BACKDROP_BUBBLE_SPOTS.map((spot, index) => {
          const name = spot.photo === undefined ? undefined : names[spot.photo];
          const size = `min(${spot.size}px, ${((spot.size / DESIGN_WIDTH) * 100).toFixed(2)}vw)`;
          return (
            // 写真が替わったら、玉を作り直して浮かび出させる
            <div
              key={`${index}-${name ?? "empty"}`}
              className="question-bubble animate-fade"
              style={{
                top: `${spot.top}%`,
                ...(spot.left === undefined
                  ? { right: `${spot.right ?? 0}%` }
                  : { left: `${spot.left}%` }),
                width: size,
                height: size,
              }}
            >
              <span
                className="question-bubble-ball"
                data-bubble-photo={name ? "" : undefined}
                style={{
                  backgroundImage: name ? `url(/backdrops/${name}.jpg)` : undefined,
                  animationDuration: `${spot.float}s`,
                  animationDelay: `-${spot.delay}s`,
                }}
              />
            </div>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

/**
 * 初めて答える人の質問票：1問ずつ進め、答えるたびに保存する（閉じても続きから。設計判断 136）。
 * 選ぶ設問は選ぶと次へ進む。答えると「あなたのAI」がひとこと返し、理解度が上がる。
 * 段（基本情報・希望条件・価値観）を答え終えたら、あなたのAIが励ます（設計判断 161）。
 * 自己紹介は、それまでの答えから下書きを作れる。希望条件を答え終えたら、条件に合う人数を出す（10人以上のとき）
 */
export function QuestionFlow({
  answers,
  flowIndex,
  serviceArea,
  homePrefecture,
  onAnswer,
  onMove,
  onFinished,
}: {
  answers: Answers;
  /** 全体での位置（QUESTION_FLOW の添字） */
  flowIndex: number;
  serviceArea: readonly string[];
  homePrefecture: string | null;
  onAnswer: (id: string, value: AnswerValue) => void;
  onMove: (flowIndex: number) => void;
  /** 最後の設問を保存したら、サーバーが返した次の画面を渡す */
  onFinished: (next: string) => void;
}) {
  const current = QUESTION_FLOW[flowIndex];
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reaction, setReaction] = useState<FlowReaction | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [drafted, setDrafted] = useState(false);
  const timer = useRef<number | null>(null);
  const busy = useRef(false);
  const countAsked = useRef(false);
  const stepIndex = current?.stepIndex ?? 0;

  // 希望条件を答え終えたら、保存した条件に合う人数を1回だけ聞く（少なければ出さない）
  useEffect(() => {
    if (stepIndex < COUNT_FROM_STEP || countAsked.current) return;
    countAsked.current = true;
    api
      .getMatchingCount()
      .then((result) => setCount(result.count))
      .catch(() => undefined);
  }, [stepIndex]);

  useEffect(() => {
    if (current) trackQuestion(current.number, QUESTIONNAIRE[current.stepIndex]?.id ?? "");
  }, [current]);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  if (!current) return null;
  const { question } = current;
  const step = QUESTIONNAIRE[current.stepIndex];
  const progress = flowProgress(flowIndex);
  const understanding = aiUnderstanding(answers);
  const last = flowIndex === QUESTION_FLOW.length - 1;
  const countText = stepIndex >= COUNT_FROM_STEP ? matchingCountText(count) : null;
  const draft = question.id === "self_intro" ? selfIntroDraft(answers) : null;

  async function next(value: AnswerValue | undefined) {
    // 選んだあとの自動の「次へ」が残っていれば取り消す（「次へ」も押したとき、二重に進まないように）
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (busy.current) return;
    const problem = validate(question, value);
    setError(problem);
    setFormError(null);
    if (problem) return;
    busy.current = true;
    setSaving(true);
    try {
      const result = await api.saveQuestionnaire({
        answers: {
          [question.id]: value === undefined || isEmptyAnswer(value) ? emptyFor(question) : value,
        },
      });
      setReaction(flowReaction(flowIndex, value));
      setDrafted(false);
      if (last) {
        onFinished(result.next);
      } else {
        onMove(flowIndex + 1);
        window.scrollTo({ top: 0 });
      }
    } catch (e) {
      if (e instanceof ApiError) {
        setFormError(e.message);
        const detail = e.details?.[question.id];
        if (detail) setError(detail);
      } else {
        setFormError("保存できませんでした。");
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function change(value: AnswerValue) {
    onAnswer(question.id, value);
    setError(null);
    if (timer.current) window.clearTimeout(timer.current);
    if (advancesOnSelect(question)) {
      timer.current = window.setTimeout(() => void next(value), ADVANCE_DELAY_MS);
    }
  }

  function back() {
    if (timer.current) window.clearTimeout(timer.current);
    setError(null);
    setFormError(null);
    setReaction(null);
    onMove(flowIndex - 1);
  }

  // 背景のシャボン玉の写真（4問ごとに次の組に替える。設計判断 173）
  const backdrop = backdropNames(answers, flowIndex);

  return (
    <div className="space-y-5">
      <Bubbles names={backdrop} />

      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <p className="font-bold text-brand-strong">
            {step?.title}・{progress.number} / {progress.total}
          </p>
          <p className="text-muted">{flowRemainingText(flowIndex)}</p>
        </div>
        <div
          role="progressbar"
          aria-label="質問の進み具合"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.number}
          className="h-1.5 overflow-hidden rounded-full bg-line"
        >
          <div
            className="h-full rounded-full bg-brand transition-[width] duration-500"
            style={{ width: `${(progress.number / progress.total) * 100}%` }}
          />
        </div>
      </div>

      <section aria-label="あなたのAI" className="glass flex items-center gap-3 rounded-2xl p-3">
        <AiOrb size={44} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-xs font-bold text-muted">
            あなたのAIの理解度 <span className="text-brand-strong">{understanding}%</span>
          </p>
          <p
            className={reaction?.cheer ? "text-sm font-bold text-brand-strong" : "text-sm"}
            aria-live="polite"
          >
            {reaction?.text ?? "答えるほど、あなたらしく話します。"}
          </p>
        </div>
      </section>

      {countText ? (
        <p className="rounded-2xl bg-brand-soft/70 px-4 py-3 text-sm font-bold text-brand-strong">
          {countText}
        </p>
      ) : null}

      <Card className="space-y-4">
        <QuestionInput
          key={question.id}
          question={question}
          value={answers[question.id]}
          error={error ?? undefined}
          serviceArea={serviceArea}
          homePrefecture={homePrefecture}
          onChange={change}
        />
        {QUESTION_HELP[question.id] ? (
          <HelpLink to={QUESTION_HELP[question.id]!} label={question.label} newTab />
        ) : null}
        {draft && isEmptyAnswer(answers.self_intro) ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onAnswer("self_intro", draft);
              setDrafted(true);
            }}
          >
            答えから下書きを作る
          </Button>
        ) : null}
        {drafted ? <p className="text-sm text-muted">{SELF_INTRO_DRAFT_HINT}</p> : null}
      </Card>

      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      <div className="space-y-3">
        <Button type="button" onClick={() => void next(answers[question.id])} loading={saving}>
          {last ? "保存して写真へ" : "次へ"}
        </Button>
        {flowIndex > 0 ? (
          <Button type="button" variant="ghost" onClick={back} disabled={saving}>
            戻る
          </Button>
        ) : null}
      </div>

      {backdrop.length > 0 ? (
        <p className="text-center text-xs text-muted">{BACKDROP_NOTE}</p>
      ) : null}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { ApiError } from "@sakini/api-client";
import {
  AGENT_ACTION_TEXT,
  AGENT_BIRTH_TEXT,
  AGENT_LIMIT_TEXT,
  AGENT_PREVIEW_TEXT,
  AGENT_START_TEXT,
  AI_PROMISE_TEXT,
  PATHS,
  PERSONA_TEXT_FOLD,
  agentBirthStep,
  agentGreeting,
  personaStyleLabels,
  previewExcerpt,
  truncateAiReportExcerpt,
  type AgentPreviewResponse,
  type Persona,
} from "@sakini/shared";
import { AgentAvatar } from "@/components/agent-avatar";
import { AiOrb } from "@/components/ai-orb";
import { AiReport } from "@/components/ai-report";
import { CheckIcon, SparkleIcon } from "@/components/icons";
import { ShareCardDialog } from "@/components/share-card-dialog";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/** できあがったときに、アバターのまわりへ飛び散る光の粒（いいねの粒と同じ動き） */
const BIRTH_BURST = Array.from({ length: 10 }, (_, i) => {
  const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
  return {
    dx: `${Math.round(Math.cos(angle) * 92)}px`,
    dy: `${Math.round(Math.sin(angle) * 80)}px`,
    sparkle: i % 2 === 0,
  };
});

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function AgentPanel({
  initialPersona,
  avatarSeed,
  nickname,
  ageVerified,
}: {
  initialPersona: Persona | null;
  /** アバターの色と形を決める（本人の利用者 ID。設計判断 201） */
  avatarSeed: string;
  /** シェアする画像に載せるニックネーム（載せるかは画像を作るときに選べる） */
  nickname: string | null;
  /** 年齢確認が済んでいるか（まだなら、次は年齢確認だと伝える。設計判断 135） */
  ageVerified: boolean;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const [persona, setPersona] = useState(initialPersona);
  const [preview, setPreview] = useState<AgentPreviewResponse | null>(null);
  const [nextPath, setNextPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  // 作っている間の演出（作り直しなら recreating）と、できあがった直後か（アバターが弾んで出てくる）
  const [birth, setBirth] = useState<{ recreating: boolean } | null>(null);
  const [justBorn, setJustBorn] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const styles = useMemo(() => (persona ? personaStyleLabels(persona.style) : []), [persona]);
  const editNoteId = useId();
  const regenerateNoteId = useId();

  async function generate() {
    setGenerating(true);
    setError(null);
    setJustBorn(false);
    setBirth({ recreating: persona !== null });
    try {
      // 早くできても、作っている様子を少し見せる（動きを減らす設定なら待たない。設計判断 201）
      const [result] = await Promise.all([
        api.generateAgent(),
        reduced ? undefined : wait(AGENT_BIRTH_TEXT.minMs),
      ]);
      setPersona(result.persona);
      setNextPath(result.next);
      setPreview(null);
      setBirth(null);
      setJustBorn(true);
      router.refresh();
      await runPreview();
    } catch (e) {
      setBirth(null);
      setError(e instanceof ApiError ? e.message : "AIを作れませんでした。");
    } finally {
      setGenerating(false);
    }
  }

  async function runPreview() {
    setPreviewing(true);
    setError(null);
    try {
      setPreview(await api.previewAgent());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "サンプル会話を作れませんでした。");
    } finally {
      setPreviewing(false);
    }
  }

  if (!persona) {
    if (birth) return <AgentBirthStage recreating={false} reduced={reduced} />;
    return (
      <div className="space-y-4">
        <Card>
          <p>質問票の回答から、あなたのAIの自己紹介と話し方、見た目を作ります。</p>
        </Card>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Button type="button" onClick={generate} loading={generating}>
          あなたのAIを作る
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {birth ? (
        <AgentBirthStage recreating={birth.recreating} reduced={reduced} />
      ) : (
        <Card className="space-y-4">
          <AgentHero
            key={`hero-${persona.version}`}
            seed={avatarSeed}
            style={persona.style}
            justBorn={justBorn}
          />
          <div className="flex items-center justify-between">
            <h2 className="font-bold">あなたのAIの設定</h2>
            <span className="text-xs text-muted">バージョン {persona.version}</span>
          </div>
          <PersonaText key={`text-${persona.version}`} text={persona.personaText} />
          {styles.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {styles.map((s) => (
                <li
                  key={s}
                  className="rounded-full bg-brand-soft px-3 py-1 text-xs text-brand-strong"
                >
                  {s}
                </li>
              ))}
            </ul>
          ) : null}
          <AiReport
            key={`persona-${persona.version}`}
            target={{ source: "persona", excerpt: truncateAiReportExcerpt(persona.personaText) }}
          />
        </Card>
      )}

      {/* ホームと審査待ちの画面から「#sample」で移る（画像にしてシェアする。設計判断 143） */}
      <section id="sample" aria-labelledby="sample-heading" className="scroll-mt-20 space-y-3">
        <h2 id="sample-heading" className="text-lg font-bold">
          サンプル会話
        </h2>
        {preview ? (
          <Card className="space-y-3">
            <p className="text-sm text-muted">
              テスト相手：{preview.counterpart.displayName}（{preview.counterpart.summary}）
            </p>
            <ol className="space-y-3">
              {preview.messages.map((m) => (
                <li
                  key={m.turn}
                  className={`flex ${m.speaker === "a" ? "justify-end" : "justify-start"}`}
                >
                  <p
                    className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm leading-6 ${
                      m.speaker === "a" ? "bg-brand text-white" : "bg-canvas"
                    }`}
                  >
                    <span className="sr-only">
                      {m.speaker === "a" ? "あなたのAI：" : "テスト相手のAI："}
                    </span>
                    {m.content}
                  </p>
                </li>
              ))}
            </ol>
            <div className="rounded-xl bg-canvas p-3 text-sm">
              <p className="font-bold">
                あなたのAIの判定：
                {preview.judgment.decision === "ok" ? "相性あり" : "見送り"}
                （スコア {preview.judgment.score.toFixed(2)}）
              </p>
              <ul className="mt-1 list-disc pl-5 text-muted">
                {preview.judgment.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-muted">
              会話エンジン：{preview.engine.name} {preview.engine.version}
              {preview.engine.name === "mock" ? "（仮の会話エンジンで、LLMは使っていません）" : ""}
            </p>
            <Button type="button" variant="secondary" onClick={() => setSharing(true)}>
              画像にしてシェア
            </Button>
            <AiReport
              target={{
                source: "preview",
                excerpt: previewExcerpt(preview.messages, preview.judgment.reasons),
              }}
            />
          </Card>
        ) : (
          <>
            <Button type="button" variant="secondary" onClick={runPreview} loading={previewing}>
              サンプル会話を見る
            </Button>
            {/* 20〜30秒かかるので、待つ間に知らせる（設計判断 166） */}
            {previewing ? (
              <p role="status" className="text-sm text-muted">
                {AGENT_PREVIEW_TEXT.waiting}
              </p>
            ) : null}
          </>
        )}
      </section>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {sharing && preview ? (
        <ShareCardDialog
          nickname={nickname}
          counterpartName={preview.counterpart.displayName}
          messages={preview.messages}
          styleLabels={styles}
          onClose={() => setSharing(false)}
        />
      ) : null}

      <div className="space-y-3">
        {ageVerified ? null : <p className="text-sm text-muted">{AGENT_START_TEXT.toAgeNote}</p>}
        <ButtonLink href={nextPath ?? PATHS.onboarding}>
          {ageVerified ? AGENT_START_TEXT.start : AGENT_START_TEXT.toAge}
        </ButtonLink>
        {/* 話し始める前に、AI が話すこと・話さないこと・止め方を読めるようにする（設計判断 250） */}
        <p className="text-center text-sm">
          <Link href={PATHS.promise} className="font-bold underline">
            {AI_PROMISE_TEXT.link}
          </Link>
          <span className="block text-xs text-muted">{AI_PROMISE_TEXT.linkNote}</span>
        </p>
      </div>

      {/* 直すのは回答か、同じ回答のまま AI だけを作り直すのかを、名前と説明で分ける（設計判断 170） */}
      <div className="space-y-4">
        <div className="space-y-1.5">
          <ButtonLink href={PATHS.profile} variant="secondary" describedBy={editNoteId}>
            {AGENT_ACTION_TEXT.editAnswers}
          </ButtonLink>
          <p id={editNoteId} className="text-center text-xs text-muted">
            {AGENT_ACTION_TEXT.editAnswersNote}
          </p>
        </div>
        <div className="space-y-1.5">
          <Button
            type="button"
            variant="ghost"
            onClick={generate}
            loading={generating}
            aria-describedby={regenerateNoteId}
          >
            {AGENT_ACTION_TEXT.regenerate}
          </Button>
          <p id={regenerateNoteId} className="text-center text-xs text-muted">
            {AGENT_ACTION_TEXT.regenerateNote}
          </p>
        </div>
        {/* 作り直し（回答を直したときを含む）とサンプル会話は1日3回まで（設計判断 153） */}
        <p className="text-center text-xs text-muted">{AGENT_LIMIT_TEXT.note}</p>
      </div>
    </div>
  );
}

/**
 * あなたのAIを作っている間の演出（設計判断 201）。光の玉のまわりで、作る段（回答を読んでいます → … → 仕上げています）を
 * 順に進める。作り直しのときは、画面の下のボタンから押されるので、演出の所まで画面を動かす
 */
function AgentBirthStage({ recreating, reduced }: { recreating: boolean; reduced: boolean }) {
  const [step, setStep] = useState(0);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    const started = Date.now();
    const timer = window.setInterval(() => setStep(agentBirthStep(Date.now() - started)), 200);
    return () => window.clearInterval(timer);
    // 演出を出したときに1回だけ動かす（あとで設定が変わっても、動かし直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section
      ref={ref}
      aria-busy="true"
      className="glass flex flex-col items-center gap-6 rounded-[var(--radius-card)] px-5 py-10 text-center"
    >
      <AiOrb size={88} />
      <p role="status" className="text-lg font-bold">
        {recreating ? AGENT_BIRTH_TEXT.recreating : AGENT_BIRTH_TEXT.creating}
      </p>
      <ol className="space-y-2 text-left text-sm">
        {AGENT_BIRTH_TEXT.steps.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? "step" : undefined}
            className={`flex items-center gap-2 transition-opacity duration-500 ${
              i === step ? "font-bold text-brand-strong" : i < step ? "text-muted" : "opacity-35"
            }`}
          >
            <span aria-hidden="true" className="flex size-4 items-center justify-center">
              {i < step ? (
                <CheckIcon width={16} height={16} />
              ) : i === step ? (
                <SparkleIcon width={16} height={16} className="animate-sparkle" />
              ) : (
                <span className="size-1.5 rounded-full bg-current" />
              )}
            </span>
            {label}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * あなたのAIのアバターと、ひとことのあいさつ（設計判断 201）。できあがった直後は、アバターが弾んで出てきて、
 * まわりに光の粒が飛ぶ。ふだんは、ゆっくり浮かぶ（動きを減らす設定では止まる）
 */
function AgentHero({
  seed,
  style,
  justBorn,
}: {
  seed: string;
  style: Readonly<Record<string, unknown>>;
  justBorn: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 pt-1 text-center">
      {justBorn ? (
        <p role="status" className="animate-rise font-bold text-brand-strong">
          {AGENT_BIRTH_TEXT.born}
        </p>
      ) : null}
      <div className="relative">
        <div className={justBorn ? "animate-pop" : "animate-float"}>
          <AgentAvatar
            seed={seed}
            style={style}
            size={132}
            label={AGENT_BIRTH_TEXT.avatarLabel}
            className="drop-shadow-[0_10px_24px_rgba(13,148,136,0.25)]"
          />
        </div>
        {justBorn ? (
          <span aria-hidden="true" className="pointer-events-none absolute inset-0">
            {BIRTH_BURST.map((b, i) => (
              <span
                key={i}
                className={`burst-dot [animation-fill-mode:both] ${b.sparkle ? "text-glow-2" : "size-2 rounded-full bg-glow-1"}`}
                style={{ "--dx": b.dx, "--dy": b.dy, animationDelay: "180ms" } as CSSProperties}
              >
                {b.sparkle ? <SparkleIcon width={14} height={14} /> : null}
              </span>
            ))}
          </span>
        ) : null}
      </div>
      <p
        className={`relative max-w-[18rem] text-balance rounded-2xl bg-canvas px-4 py-2 text-sm leading-6 [word-break:auto-phrase] ${
          justBorn ? "animate-rise" : ""
        }`}
        style={justBorn ? { animationDelay: "420ms" } : undefined}
      >
        <span className="sr-only">あなたのAIのあいさつ：</span>
        {agentGreeting(style)}
      </p>
    </div>
  );
}

/**
 * 設定の文章（人物像）。長いので、はじめは最初の3行だけを見せ、「続きを読む」で全部を開く
 * （オーナーの判断 2026-12-05）。3行に収まるときは、ボタンを出さない
 */
function PersonaText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  // はじめ（サーバーで描くとき）は文字の数で決め、画面が開いたら、実際にはみ出しているかで決め直す
  const [overflowing, setOverflowing] = useState(text.length > PERSONA_TEXT_FOLD.minChars);
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, text]);

  return (
    <div>
      <p
        id={id}
        ref={ref}
        className={`whitespace-pre-wrap text-sm leading-7 ${open ? "" : "line-clamp-3"}`}
      >
        {text}
      </p>
      {overflowing || open ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          className="mt-1 text-sm font-bold text-brand-strong underline-offset-4 hover:underline"
        >
          {open ? PERSONA_TEXT_FOLD.less : PERSONA_TEXT_FOLD.more}
        </button>
      ) : null}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { ApiError } from "@sakini/api-client";
import {
  AGENT_ACTION_TEXT,
  AGENT_LIMIT_TEXT,
  AGENT_PREVIEW_TEXT,
  AGENT_START_TEXT,
  PATHS,
  personaStyleLabels,
  previewExcerpt,
  truncateAiReportExcerpt,
  type AgentPreviewResponse,
  type Persona,
} from "@sakini/shared";
import { AiReport } from "@/components/ai-report";
import { ShareCardDialog } from "@/components/share-card-dialog";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";

export function AgentPanel({
  initialPersona,
  nickname,
  ageVerified,
}: {
  initialPersona: Persona | null;
  /** シェアする画像に載せるニックネーム（載せるかは画像を作るときに選べる） */
  nickname: string | null;
  /** 年齢確認が済んでいるか（まだなら、次は年齢確認だと伝える。設計判断 135） */
  ageVerified: boolean;
}) {
  const router = useRouter();
  const [persona, setPersona] = useState(initialPersona);
  const [preview, setPreview] = useState<AgentPreviewResponse | null>(null);
  const [nextPath, setNextPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const styles = useMemo(() => (persona ? personaStyleLabels(persona.style) : []), [persona]);
  const editNoteId = useId();
  const regenerateNoteId = useId();

  async function generate() {
    setGenerating(true);
    setError(null);
    try {
      const result = await api.generateAgent();
      setPersona(result.persona);
      setNextPath(result.next);
      setPreview(null);
      router.refresh();
      await runPreview();
    } catch (e) {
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
    return (
      <div className="space-y-4">
        <Card>
          <p>質問票の回答から、あなたのAIの自己紹介と話し方を作ります。</p>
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
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">あなたのAIの設定</h2>
          <span className="text-xs text-muted">バージョン {persona.version}</span>
        </div>
        <p className="whitespace-pre-wrap text-sm leading-7">{persona.personaText}</p>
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

import {
  AGENT_ACTION_TEXT,
  AGENT_LIMIT_TEXT,
  AGENT_PREVIEW_TEXT,
  AGENT_START_TEXT,
  personaStyleLabels,
  previewExcerpt,
  truncateAiReportExcerpt,
  type AgentPreviewResponse,
  type AiReportRequest,
  type Persona,
} from "@sakini/shared";
import { useState } from "react";
import { View } from "react-native";
import { font, makeStyles, radius, space } from "@/theme";
import { AiReportAction } from "./ai-report";
import { OnboardingSteps } from "./onboarding-steps";
import { Button, Card, Chip, Muted, Notice, Title } from "./ui";
import { Text } from "./text";

export type GenerateResult =
  { ok: true; persona: Persona; next: string } | { ok: false; message: string };
export type PreviewResult =
  { ok: true; preview: AgentPreviewResponse } | { ok: false; message: string };

/** テスト相手とのサンプル会話と、あなたのAIの判定 */
function SamplePreview({
  preview,
  onReportAi,
}: {
  preview: AgentPreviewResponse;
  onReportAi: (request: AiReportRequest) => Promise<void>;
}) {
  const styles = useStyles();
  return (
    <Card>
      <Muted>
        テスト相手：{preview.counterpart.displayName}（{preview.counterpart.summary}）
      </Muted>
      <View style={styles.messages}>
        {preview.messages.map((m) => {
          const mine = m.speaker === "a";
          return (
            <View key={m.turn} style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
              <Text
                style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}
                accessibilityLabel={`${mine ? "あなたのAI" : "テスト相手のAI"}：${m.content}`}
              >
                {m.content}
              </Text>
            </View>
          );
        })}
      </View>
      <View style={styles.judgment}>
        <Text style={styles.judgmentTitle}>
          あなたのAIの判定：{preview.judgment.decision === "ok" ? "相性あり" : "見送り"}
          （スコア {preview.judgment.score.toFixed(2)}）
        </Text>
        {preview.judgment.reasons.map((reason) => (
          <Muted key={reason}>・{reason}</Muted>
        ))}
      </View>
      <Text style={styles.engine}>
        会話エンジン：{preview.engine.name} {preview.engine.version}
        {preview.engine.name === "mock" ? "（仮の会話エンジンで、LLMは使っていません）" : ""}
      </Text>
      <AiReportAction
        target={{
          source: "preview",
          excerpt: previewExcerpt(preview.messages, preview.judgment.reasons),
        }}
        onSubmit={onReportAi}
      />
    </Card>
  );
}

/**
 * あなたのAI（Web の onboarding/agent/agent-panel.tsx と同じ流れと文言）。
 * 質問票の回答から作り、サンプル会話であなたらしいかを確かめてもらう。
 * 会話をシェアする画像は、アプリでは出さない（オーナーの判断。Notion の別の作業）
 */
export function AgentView({
  initialPersona,
  onboarding,
  ageVerified = true,
  onGenerate,
  onPreview,
  onStart,
  onEditQuestionnaire,
  onReportAi,
}: {
  initialPersona: Persona | null;
  /** 登録の手続きの途中か（手順の表示を出す） */
  onboarding: boolean;
  /** 年齢確認が済んでいるか（まだなら、次は年齢確認だと伝える。設計判断 135） */
  ageVerified?: boolean;
  onGenerate: () => Promise<GenerateResult>;
  onPreview: () => Promise<PreviewResult>;
  /** 「このAIではじめる」。作り直したときは、そのとき返った次の画面を渡す */
  onStart: (next: string | null) => void;
  onEditQuestionnaire: () => void;
  /** AI が作った内容（設定・サンプル会話）の報告 */
  onReportAi: (request: AiReportRequest) => Promise<void>;
}) {
  const styles = useStyles();
  const [persona, setPersona] = useState(initialPersona);
  const [preview, setPreview] = useState<AgentPreviewResponse | null>(null);
  const [nextPath, setNextPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const styleLabels = persona ? personaStyleLabels(persona.style) : [];

  async function runPreview() {
    setPreviewing(true);
    setError(null);
    const result = await onPreview();
    if (result.ok) setPreview(result.preview);
    else setError(result.message);
    setPreviewing(false);
  }

  async function generate() {
    setGenerating(true);
    setError(null);
    const result = await onGenerate();
    if (result.ok) {
      setPersona(result.persona);
      setNextPath(result.next);
      setPreview(null);
      setGenerating(false);
      await runPreview();
      return;
    }
    setError(result.message);
    setGenerating(false);
  }

  return (
    <View style={styles.stack}>
      {onboarding ? <OnboardingSteps current="agent" /> : null}
      <Title title="あなたのAI" lead={AGENT_ACTION_TEXT.lead} />
      {persona ? (
        <>
          <Card>
            <View style={styles.personaHeader}>
              <Text style={styles.cardTitle}>あなたのAIの設定</Text>
              <Muted>バージョン {persona.version}</Muted>
            </View>
            <Text style={styles.personaText}>{persona.personaText}</Text>
            {styleLabels.length > 0 ? (
              <View style={styles.tags}>
                {styleLabels.map((label) => (
                  <Chip key={label} label={label} />
                ))}
              </View>
            ) : null}
            <AiReportAction
              key={`persona-${persona.version}`}
              target={{ source: "persona", excerpt: truncateAiReportExcerpt(persona.personaText) }}
              onSubmit={onReportAi}
            />
          </Card>

          <View style={styles.section}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              サンプル会話
            </Text>
            {preview ? (
              <SamplePreview preview={preview} onReportAi={onReportAi} />
            ) : (
              <>
                <Button variant="secondary" onPress={() => void runPreview()} loading={previewing}>
                  サンプル会話を見る
                </Button>
                {/* 20〜30秒かかるので、待つ間に知らせる（設計判断 166） */}
                {previewing ? <Muted>{AGENT_PREVIEW_TEXT.waiting}</Muted> : null}
              </>
            )}
          </View>

          {error ? <Notice tone="danger">{error}</Notice> : null}
          {ageVerified ? null : <Muted>{AGENT_START_TEXT.toAgeNote}</Muted>}
          <Button onPress={() => onStart(nextPath)}>
            {ageVerified ? AGENT_START_TEXT.start : AGENT_START_TEXT.toAge}
          </Button>
          {/* 直すのは回答か、同じ回答のまま AI だけを作り直すのかを、名前と説明で分ける（設計判断 170） */}
          <View style={styles.action}>
            <Button variant="secondary" onPress={onEditQuestionnaire}>
              {AGENT_ACTION_TEXT.editAnswers}
            </Button>
            <Muted>{AGENT_ACTION_TEXT.editAnswersNote}</Muted>
          </View>
          <View style={styles.action}>
            <Button variant="text" onPress={() => void generate()} loading={generating}>
              {AGENT_ACTION_TEXT.regenerate}
            </Button>
            <Muted>{AGENT_ACTION_TEXT.regenerateNote}</Muted>
          </View>
          {/* 作り直し（回答を直したときを含む）とサンプル会話は1日3回まで（設計判断 153） */}
          <Muted>{AGENT_LIMIT_TEXT.note}</Muted>
        </>
      ) : (
        <>
          <Card>
            <Text style={styles.body}>
              質問票の回答から、あなたのAIの自己紹介と話し方を作ります。
            </Text>
          </Card>
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <Button onPress={() => void generate()} loading={generating}>
            あなたのAIを作る
          </Button>
          {generating ? <Muted>あなたのAIを作っています。少しお待ちください。</Muted> : null}
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  section: { gap: space.md },
  // ボタンと、その下の「押すと何が変わるか」の説明を近づけて、組だと分かるようにする
  action: { gap: space.xs },
  sectionTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  cardTitle: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  personaHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  personaText: { color: colors.ink, fontSize: font.small, lineHeight: 24 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  messages: { gap: space.sm },
  row: { flexDirection: "row" },
  rowMine: { justifyContent: "flex-end" },
  rowTheirs: { justifyContent: "flex-start" },
  bubble: {
    maxWidth: "85%",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    fontSize: font.small,
    lineHeight: 22,
    overflow: "hidden",
  },
  bubbleMine: { backgroundColor: colors.brand, color: colors.white },
  bubbleTheirs: { backgroundColor: colors.canvas, color: colors.ink },
  judgment: { gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: colors.canvas },
  judgmentTitle: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  engine: { color: colors.muted, fontSize: 12 },
}));

import {
  AGENT_ACTION_TEXT,
  AGENT_BIRTH_TEXT,
  AGENT_LIMIT_TEXT,
  AGENT_PREVIEW_TEXT,
  AGENT_START_TEXT,
  AI_PROMISE_TEXT,
  PERSONA_TEXT_FOLD,
  agentBirthStep,
  agentGreeting,
  personaStyleLabels,
  previewExcerpt,
  truncateAiReportExcerpt,
  type AgentPreviewResponse,
  type AiReportRequest,
  type Persona,
} from "@sakini/shared";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useReducedMotion } from "@/lib/reduced-motion";
import { font, makeStyles, radius, space, useColors } from "@/theme";
import { AgentAvatar } from "./agent-avatar";
import { AiReportAction } from "./ai-report";
import { CheckIcon, SparkleIcon } from "./icons";
import { AiOrb, Burst, Float, PopIn, RiseIn } from "./motion";
import { OnboardingSteps } from "./onboarding-steps";
import { Button, Card, Chip, LinkRow, Muted, Notice, Title, useScrollToTop } from "./ui";
import { PhraseText, Text } from "./text";

export type GenerateResult =
  { ok: true; persona: Persona; next: string } | { ok: false; message: string };
export type PreviewResult =
  { ok: true; preview: AgentPreviewResponse } | { ok: false; message: string };

/** 飾りなので読み上げない */
const HIDDEN = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  avatarSeed,
  onboarding,
  ageVerified = true,
  onGenerate,
  onPreview,
  onStart,
  onOpenPromise,
  onEditQuestionnaire,
  onReportAi,
}: {
  initialPersona: Persona | null;
  /** アバターの色と形を決める値（本人の利用者 ID。設計判断 201） */
  avatarSeed: string;
  /** 登録の手続きの途中か（手順の表示を出す） */
  onboarding: boolean;
  /** 年齢確認が済んでいるか（まだなら、次は年齢確認だと伝える。設計判断 135） */
  ageVerified?: boolean;
  onGenerate: () => Promise<GenerateResult>;
  onPreview: () => Promise<PreviewResult>;
  /** 「このAIではじめる」。作り直したときは、そのとき返った次の画面を渡す */
  onStart: (next: string | null) => void;
  /** 「あなたのAIの約束」の画面を開く（設計判断 250） */
  onOpenPromise: () => void;
  onEditQuestionnaire: () => void;
  /** AI が作った内容（設定・サンプル会話）の報告 */
  onReportAi: (request: AiReportRequest) => Promise<void>;
}) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const scrollToTop = useScrollToTop();
  const [persona, setPersona] = useState(initialPersona);
  const [preview, setPreview] = useState<AgentPreviewResponse | null>(null);
  const [nextPath, setNextPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  // 作っている間の演出（作り直しか）と、できあがった直後か（アバターが弾んで出る。設計判断 201）
  const [birth, setBirth] = useState<{ recreating: boolean } | null>(null);
  const [justBorn, setJustBorn] = useState(false);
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
    setJustBorn(false);
    setBirth({ recreating: persona !== null });
    // 作っている様子は、画面の上のほう（設定のカードの場所）に出すので、上へ戻す
    scrollToTop();
    // 早くできても、作っている様子を少し見せる（動きを減らす設定なら待たない。失敗はすぐ知らせる）
    const shown = reduced ? Promise.resolve() : wait(AGENT_BIRTH_TEXT.minMs);
    const result = await onGenerate();
    if (result.ok) {
      await shown;
      setPersona(result.persona);
      setNextPath(result.next);
      setPreview(null);
      setBirth(null);
      setJustBorn(true);
      setGenerating(false);
      await runPreview();
      return;
    }
    setBirth(null);
    setError(result.message);
    setGenerating(false);
  }

  return (
    <View style={styles.stack}>
      {onboarding ? <OnboardingSteps current="agent" /> : null}
      <Title title="あなたのAI" lead={AGENT_ACTION_TEXT.lead} />
      {persona ? (
        <>
          {birth ? (
            <AgentBirthStage recreating={birth.recreating} />
          ) : (
            <Card>
              <AgentHero
                key={`hero-${persona.version}`}
                seed={avatarSeed}
                style={persona.style}
                justBorn={justBorn}
              />
              <View style={styles.personaHeader}>
                <Text style={styles.cardTitle}>あなたのAIの設定</Text>
                <Muted>バージョン {persona.version}</Muted>
              </View>
              <PersonaText key={`text-${persona.version}`} text={persona.personaText} />
              {styleLabels.length > 0 ? (
                <View style={styles.tags}>
                  {styleLabels.map((label) => (
                    <Chip key={label} label={label} />
                  ))}
                </View>
              ) : null}
              <AiReportAction
                key={`persona-${persona.version}`}
                target={{
                  source: "persona",
                  excerpt: truncateAiReportExcerpt(persona.personaText),
                }}
                onSubmit={onReportAi}
              />
            </Card>
          )}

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
          <LinkRow label={AI_PROMISE_TEXT.link} onPress={onOpenPromise} />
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
          {birth ? (
            <AgentBirthStage recreating={false} />
          ) : (
            <>
              <Card>
                <Text style={styles.body}>
                  質問票の回答から、あなたのAIの自己紹介と話し方、見た目を作ります。
                </Text>
              </Card>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              <Button onPress={() => void generate()} loading={generating}>
                あなたのAIを作る
              </Button>
            </>
          )}
        </>
      )}
    </View>
  );
}

/**
 * あなたのAIを作っている間の演出（Web の AgentBirthStage と同じ段と文言。設計判断 201）。
 * 光の玉のまわりで、段が順に進む（回答を読んでいます → 話し方を決めています → …）
 */
function AgentBirthStage({ recreating }: { recreating: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const [step, setStep] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setStep(agentBirthStep(Date.now() - started)), 200);
    return () => clearInterval(timer);
  }, []);
  return (
    <Card>
      <View style={styles.birth} accessibilityState={{ busy: true }}>
        <AiOrb size={88} />
        <Text style={styles.birthTitle} accessibilityLiveRegion="polite">
          {recreating ? AGENT_BIRTH_TEXT.recreating : AGENT_BIRTH_TEXT.creating}
        </Text>
        <View style={styles.steps}>
          {AGENT_BIRTH_TEXT.steps.map((label, i) => {
            const state = i < step ? "done" : i === step ? "current" : "todo";
            return (
              <View key={label} style={[styles.step, state === "todo" && styles.stepTodo]}>
                <View {...HIDDEN} style={styles.stepMark}>
                  {state === "done" ? (
                    <CheckIcon color={colors.muted} size={16} />
                  ) : state === "current" ? (
                    <SparkleIcon color={colors.brandText} size={16} />
                  ) : (
                    <View style={[styles.stepDot, { backgroundColor: colors.muted }]} />
                  )}
                </View>
                {/* いまの段は「選ばれている」として読み上げる（Web の aria-current） */}
                <Text
                  style={[styles.stepText, state === "current" && styles.stepCurrent]}
                  accessibilityState={{ selected: state === "current" }}
                >
                  {label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    </Card>
  );
}

/**
 * あなたのAIのアバターと、ひとことのあいさつ（Web の AgentHero と同じ。設計判断 201）。できあがった直後は、
 * アバターが弾んで出てきて、まわりに光の粒が飛ぶ。ふだんは、ゆっくり浮かぶ（動きを減らす設定では止まる）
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
  const styles = useStyles();
  const greeting = agentGreeting(style);
  const avatar = (
    <AgentAvatar seed={seed} style={style} size={132} label={AGENT_BIRTH_TEXT.avatarLabel} />
  );
  const bubble = (
    <View style={styles.greeting}>
      <PhraseText
        style={styles.greetingText}
        accessibilityLabel={`あなたのAIのあいさつ：${greeting}`}
      >
        {greeting}
      </PhraseText>
    </View>
  );
  return (
    <View style={styles.hero}>
      {justBorn ? (
        <RiseIn>
          <Text style={styles.born} accessibilityLiveRegion="polite">
            {AGENT_BIRTH_TEXT.born}
          </Text>
        </RiseIn>
      ) : null}
      <View style={styles.avatarBox}>
        {justBorn ? <PopIn>{avatar}</PopIn> : <Float>{avatar}</Float>}
        {justBorn ? <Burst kind="birth" delay={180} /> : null}
      </View>
      {justBorn ? <RiseIn delay={420}>{bubble}</RiseIn> : bubble}
    </View>
  );
}

/**
 * あなたのAIの設定の文章（Web の PersonaText と同じ。設計判断 201）。長いので、はじめは最初の3行だけを
 * 見せ、「続きを読む」で開く。短ければ、そのまま全部見せる（アプリでは、文字数か行数で長さを見る）
 */
function PersonaText({ text }: { text: string }) {
  const styles = useStyles();
  const long =
    text.length > PERSONA_TEXT_FOLD.minChars || text.split("\n").length > PERSONA_TEXT_FOLD.lines;
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.personaBox}>
      <Text
        style={styles.personaText}
        numberOfLines={long && !open ? PERSONA_TEXT_FOLD.lines : undefined}
      >
        {text}
      </Text>
      {long ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((value) => !value)}
          hitSlop={8}
          style={styles.fold}
        >
          <Text style={styles.foldLabel}>
            {open ? PERSONA_TEXT_FOLD.less : PERSONA_TEXT_FOLD.more}
          </Text>
        </Pressable>
      ) : null}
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
  personaBox: { gap: space.xs },
  personaText: { color: colors.ink, fontSize: font.small, lineHeight: 24 },
  fold: { alignSelf: "flex-start", paddingVertical: space.xs },
  foldLabel: { color: colors.brandText, fontSize: font.small, fontWeight: "800" },
  hero: { alignItems: "center", gap: space.md, paddingTop: space.xs },
  born: { color: colors.brandText, fontSize: font.lead, fontWeight: "800", textAlign: "center" },
  // 弾む・浮かぶアバターと、まわりへ飛ぶ光の粒の置き場（粒は箱の外まで飛ぶ）
  avatarBox: { width: 140, height: 140, alignItems: "center", justifyContent: "center" },
  greeting: {
    maxWidth: 288,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.canvas,
  },
  greetingText: { color: colors.ink, fontSize: font.small, lineHeight: 22, textAlign: "center" },
  birth: { alignItems: "center", gap: space.lg, paddingVertical: space.xl },
  birthTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800", textAlign: "center" },
  steps: { gap: space.sm },
  step: { flexDirection: "row", alignItems: "center", gap: space.sm },
  stepTodo: { opacity: 0.35 },
  stepMark: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  stepDot: { width: 6, height: 6, borderRadius: 3 },
  stepText: { color: colors.muted, fontSize: font.small },
  stepCurrent: { color: colors.brandText, fontWeight: "800" },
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

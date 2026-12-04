import {
  AGE_RETRY_BLOCKED_TEXT,
  AGE_STEP_TEXT,
  REVERIFICATION_TEXT,
  DOCUMENT_TYPES,
  ID_DOCUMENT_TEXT,
  MINIMUM_AGE,
  PATHS,
  PERSON_NAME_MAX_LENGTH,
  PERSON_NAME_TEXT,
  SELFIE_TIPS,
  ageRetryBlockedText,
  documentImageHelp,
  documentTypeLabel,
  familyNameSchema,
  givenNameSchema,
  isAdult,
  selfiePoseOf,
  todayInJapan,
  type DocumentType,
  type SelfiePose,
} from "@sakini/shared";
import { useState } from "react";
import { Image, View } from "react-native";
import {
  birthYears,
  dateParts,
  daysInMonth,
  toIsoDate,
  updateDateParts,
  type DateParts,
} from "@/lib/birth-date";
import { formatDateTime } from "@/lib/format";
import type { PickResult, PickedImage } from "@/lib/images";
import type { AgeSubmission, LatestAgeVerification } from "@/lib/registration";
import { font, makeStyles, radius, space } from "@/theme";
import { CameraDenied } from "./camera-denied";
import { OnboardingSteps } from "./onboarding-steps";
import { SelectField } from "./select-field";
import { Button, Card, Field, Muted, Notice, RadioRow, TextField, Title } from "./ui";
import { Text } from "./text";

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: `${i + 1}月`,
}));

/** 生年月日（年・月・日を一覧から選ぶ） */
function BirthDateField({
  parts,
  today,
  onChange,
}: {
  parts: DateParts;
  today: string;
  onChange: (parts: DateParts) => void;
}) {
  const styles = useStyles();
  const years = birthYears(today).map((y) => ({ value: String(y), label: `${y}年` }));
  const days = Array.from({ length: daysInMonth(parts.year, parts.month) }, (_, i) => ({
    value: String(i + 1),
    label: `${i + 1}日`,
  }));
  const set = (key: keyof DateParts) => (value: string) =>
    onChange(updateDateParts(parts, { [key]: Number(value) }));
  return (
    <Field
      label="生年月日"
      help="書類に記載されている生年月日を選んでください。運営が書類と照合します。承認後は変更できません。"
    >
      <View style={styles.dateRow}>
        <View style={styles.dateYear}>
          <SelectField
            label="生まれた年"
            placeholder="年"
            value={parts.year === null ? null : String(parts.year)}
            options={years}
            onChange={set("year")}
          />
        </View>
        <View style={styles.datePart}>
          <SelectField
            label="生まれた月"
            placeholder="月"
            value={parts.month === null ? null : String(parts.month)}
            options={MONTHS}
            onChange={set("month")}
          />
        </View>
        <View style={styles.datePart}>
          <SelectField
            label="生まれた日"
            placeholder="日"
            value={parts.day === null ? null : String(parts.day)}
            options={days}
            onChange={set("day")}
          />
        </View>
      </View>
    </Field>
  );
}

/** 氏名の欄の入力を確かめる（API と同じ決まり。設計判断 188）。問題がなければ null */
function nameError(schema: typeof familyNameSchema, value: string): string | null {
  const result = schema.safeParse(value);
  return result.success ? null : (result.error.issues[0]?.message ?? null);
}

/** 撮った・選んだ画像の確認 */
function Preview({ image, label }: { image: PickedImage; label: string }) {
  const styles = useStyles();
  return (
    <Image
      source={{ uri: image.uri }}
      style={styles.preview}
      resizeMode="contain"
      accessibilityLabel={label}
    />
  );
}

type Denied = { canAskAgain: boolean } | null;

/**
 * 年齢確認の申請（Web の /onboarding/age の申請フォームと同じ項目と文言）。
 * 書類は撮影かアルバムから。自撮りはカメラで撮ったものだけを受け付ける（オーナーの判断。なりすましを防ぐため）
 */
export function AgeFormView({
  pose,
  initialBirthDate,
  rejectReason,
  reverification = false,
  agentReady = false,
  today = todayInJapan(),
  onPickDocument,
  onTakeSelfie,
  onOpenSettings,
  onSubmit,
}: {
  pose: SelfiePose;
  initialBirthDate: string | null;
  /** 前の申請が却下された理由（却下されていなければ null） */
  rejectReason: string | null;
  /** 運営から本人確認のやり直しを頼まれている（設計判断 83） */
  reverification?: boolean;
  /** あなたのAIができてから来た（最後の手続きだと伝える。設計判断 135） */
  agentReady?: boolean;
  /** テストで「今日」を決めるため */
  today?: string;
  onPickDocument: (source: "camera" | "library") => Promise<PickResult>;
  onTakeSelfie: () => Promise<PickResult>;
  onOpenSettings: () => void;
  /** 申請する。うまくいけば null（画面は呼ぶ側が移す）、だめなら理由の文言 */
  onSubmit: (submission: AgeSubmission) => Promise<string | null>;
}) {
  const styles = useStyles();
  const [documentType, setDocumentType] = useState<DocumentType | null>(null);
  const [parts, setParts] = useState<DateParts>(() => dateParts(initialBirthDate));
  const [familyName, setFamilyName] = useState("");
  const [givenName, setGivenName] = useState("");
  const [nameErrors, setNameErrors] = useState<{
    familyName: string | null;
    givenName: string | null;
  }>({ familyName: null, givenName: null });
  const [document, setDocument] = useState<PickedImage | null>(null);
  const [selfie, setSelfie] = useState<PickedImage | null>(null);
  const [denied, setDenied] = useState<Denied>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const selectedDocument = DOCUMENT_TYPES.find((d) => d.value === documentType);
  const poseInfo = selfiePoseOf(pose);
  const birthDate = toIsoDate(parts);
  const ready =
    documentType !== null &&
    birthDate !== null &&
    familyName.trim().length > 0 &&
    document &&
    selfie;

  async function pick(run: () => Promise<PickResult>, set: (image: PickedImage) => void) {
    setError(null);
    const result = await run();
    if (result.status === "denied") {
      setDenied({ canAskAgain: result.canAskAgain });
      return;
    }
    setDenied(null);
    if (result.status === "picked") set(result.image);
  }

  async function submit() {
    if (!documentType || !birthDate || !document || !selfie) return;
    if (!isAdult(birthDate, today)) {
      setError(`${MINIMUM_AGE}歳未満の方はご利用いただけません。`);
      return;
    }
    const errors = {
      familyName: nameError(familyNameSchema, familyName),
      givenName: nameError(givenNameSchema, givenName),
    };
    setNameErrors(errors);
    if (errors.familyName || errors.givenName) {
      setError("お名前の欄を確かめてください。");
      return;
    }
    setPending(true);
    setError(null);
    const problem = await onSubmit({
      documentType,
      birthDate,
      familyName: familyName.trim(),
      givenName: givenName.trim(),
      document,
      selfie,
    });
    if (problem) {
      setError(problem);
      setPending(false);
    }
  }

  return (
    <View style={styles.stack}>
      <OnboardingSteps current="age" />
      <Title
        title="年齢確認"
        lead={agentReady ? `${AGE_STEP_TEXT.readyPrefix}${AGE_STEP_TEXT.lead}` : AGE_STEP_TEXT.lead}
      />
      {reverification ? (
        <Notice tone="warn" title={REVERIFICATION_TEXT.title}>
          {REVERIFICATION_TEXT.body}
        </Notice>
      ) : null}
      {rejectReason !== null ? (
        <Notice tone="danger" title="提出いただいた書類・自撮りでは確認できませんでした">
          {rejectReason ? `理由：${rejectReason}\n` : ""}お手数ですが、もう一度提出してください。
        </Notice>
      ) : null}

      {/* 撮る所と要らない所は、選んだ書類で変わる（Web と同じ文言。設計判断 167）。
          外国のパスポートも使えることと、マイナ免許証の選び方を添える（設計判断 184） */}
      <Field label="書類の種類" help={ID_DOCUMENT_TEXT.help}>
        <View style={styles.choices} accessibilityRole="radiogroup">
          {DOCUMENT_TYPES.map((doc) => (
            <RadioRow
              key={doc.value}
              label={doc.label}
              selected={documentType === doc.value}
              onPress={() => setDocumentType(doc.value)}
            />
          ))}
        </View>
      </Field>
      {selectedDocument?.note ? <Notice tone="warn">{selectedDocument.note}</Notice> : null}

      {/* 書類のとおりの姓・名（運営が書類と照らし合わせる。審査が済んだら消し、符号だけ残す。
          Web と同じ文言。設計判断 188） */}
      <Field label="お名前（書類のとおり）" help={PERSON_NAME_TEXT.help}>
        <View style={styles.names}>
          <TextField
            label={PERSON_NAME_TEXT.familyLabel}
            value={familyName}
            onChangeText={setFamilyName}
            autoComplete="name-family"
            textContentType="familyName"
            autoCorrect={false}
            maxLength={PERSON_NAME_MAX_LENGTH}
            error={nameErrors.familyName}
          />
          <TextField
            label={PERSON_NAME_TEXT.givenLabel}
            help={PERSON_NAME_TEXT.givenHelp}
            value={givenName}
            onChangeText={setGivenName}
            autoComplete="name-given"
            textContentType="givenName"
            autoCorrect={false}
            maxLength={PERSON_NAME_MAX_LENGTH}
            error={nameErrors.givenName}
          />
        </View>
      </Field>

      <BirthDateField parts={parts} today={today} onChange={setParts} />

      <Field label="書類の画像" help={documentImageHelp(documentType)}>
        <Card>
          {document ? <Preview image={document} label="書類の画像" /> : null}
          <Button
            variant="secondary"
            onPress={() => void pick(() => onPickDocument("camera"), setDocument)}
          >
            {document ? "撮り直す" : "書類を撮影する"}
          </Button>
          <Button
            variant="text"
            onPress={() => void pick(() => onPickDocument("library"), setDocument)}
          >
            {document ? "写真から選び直す" : "写真から選ぶ"}
          </Button>
        </Card>
      </Field>

      <Field
        label="顔認証の自撮り"
        help="書類の写真と同じ方かどうかを、運営が目視で確かめます。画像は審査が終わりしだい削除します。"
      >
        <Card>
          <View
            style={styles.pose}
            accessible
            accessibilityLabel={`自撮りのポーズ：${poseInfo?.label ?? ""}`}
          >
            <Text style={styles.poseMark}>{poseInfo?.mark}</Text>
            <View style={styles.poseText}>
              <Text style={styles.poseCaption}>このポーズで撮影してください</Text>
              <Text style={styles.poseLabel}>{poseInfo?.label}</Text>
            </View>
          </View>
          <View style={styles.tips}>
            {SELFIE_TIPS.map((tip) => (
              <Muted key={tip}>・{tip}</Muted>
            ))}
            <Muted>・その場でカメラで撮影してください（保存してある写真は使えません）</Muted>
          </View>
          {selfie ? <Preview image={selfie} label="顔認証の自撮り" /> : null}
          <Button variant="secondary" onPress={() => void pick(onTakeSelfie, setSelfie)}>
            {selfie ? "撮り直す" : "自撮りを撮影する"}
          </Button>
        </Card>
      </Field>

      {denied ? (
        <CameraDenied canAskAgain={denied.canAskAgain} onOpenSettings={onOpenSettings} />
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button onPress={() => void submit()} disabled={!ready} loading={pending}>
        提出する
      </Button>
      {pending ? <Muted>画像を送っています。そのままお待ちください。</Muted> : null}
    </View>
  );
}

/**
 * 画面から出し直せないとき（Web の /onboarding/age と同じ文言）。却下が上限に達したとき（設計判断 80）と、
 * 同じ人の登録として却下したとき（すでに登録されている・ご利用いただけません。設計判断 188）
 */
export function AgeBlockedView({
  rejectReason,
  onOpenContact,
}: {
  rejectReason: string | null;
  onOpenContact: () => void;
}) {
  const styles = useStyles();
  const blocked = ageRetryBlockedText(rejectReason);
  return (
    <View style={styles.stack}>
      <OnboardingSteps current="age" />
      <Title title="年齢確認" />
      <Notice tone="danger" title={blocked.title}>
        {blocked.body}
      </Notice>
      {blocked === AGE_RETRY_BLOCKED_TEXT && rejectReason ? (
        <Muted>前回の理由：{rejectReason}</Muted>
      ) : null}
      <Button onPress={onOpenContact}>お問い合わせ</Button>
    </View>
  );
}

/** 申請したあとの画面（審査中・承認済み。Web の /onboarding/age と同じ文言） */
export function AgeStatusView({
  approved,
  latest,
  next,
  onNext,
  reverification = false,
}: {
  approved: boolean;
  latest: LatestAgeVerification | null;
  /** 次に進むべき画面（Web のパス） */
  next: string;
  onNext: () => void;
  /** 本人確認のやり直しを審査中（設計判断 83） */
  reverification?: boolean;
}) {
  const styles = useStyles();
  return (
    <View style={styles.stack}>
      <OnboardingSteps current="age" />
      <Title
        title={
          reverification
            ? REVERIFICATION_TEXT.pendingTitle
            : approved
              ? "年齢確認が完了しています"
              : AGE_STEP_TEXT.pendingTitle
        }
        lead={
          reverification
            ? REVERIFICATION_TEXT.pendingBody
            : approved
              ? "ありがとうございました。"
              : next === PATHS.profile || next === PATHS.agent
                ? AGE_STEP_TEXT.pendingWithStepsLeft
                : AGE_STEP_TEXT.pendingReady
        }
      />
      {latest ? (
        <Card>
          <View style={styles.statusRow}>
            <Text style={styles.statusKey}>書類</Text>
            <Text style={styles.statusValue}>{documentTypeLabel(latest.documentType)}</Text>
          </View>
          <View style={styles.statusRow}>
            <Text style={styles.statusKey}>提出日時</Text>
            <Text style={styles.statusValue}>{formatDateTime(latest.createdAt)}</Text>
          </View>
          <View style={styles.statusRow}>
            <Text style={styles.statusKey}>状態</Text>
            <Text style={[styles.statusValue, styles.statusStrong]}>
              {approved ? "承認済み" : "審査待ち"}
            </Text>
          </View>
        </Card>
      ) : null}
      {approved ? null : (
        <Notice>承認されるまでは、AIマッチング・本マッチング・メッセージは使えません。</Notice>
      )}
      <Button onPress={onNext}>
        {next === PATHS.home || next === PATHS.age ? "ホームへ" : "次へ進む"}
      </Button>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  choices: { gap: space.sm },
  names: { gap: space.md },
  dateRow: { flexDirection: "row", gap: space.sm },
  dateYear: { flex: 1.4 },
  datePart: { flex: 1 },
  preview: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderRadius: radius.md,
    backgroundColor: colors.line,
  },
  pose: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.brandSoft,
  },
  poseMark: { fontSize: 44 },
  poseText: { flex: 1, gap: 2 },
  poseCaption: { color: colors.brandStrong, fontSize: 12, fontWeight: "700" },
  poseLabel: { color: colors.ink, fontSize: font.lead, fontWeight: "800", lineHeight: 22 },
  tips: { gap: 2 },
  statusRow: { flexDirection: "row", gap: space.lg },
  statusKey: { width: 72, color: colors.muted, fontSize: font.body },
  statusValue: { flex: 1, color: colors.ink, fontSize: font.body },
  statusStrong: { fontWeight: "700" },
}));

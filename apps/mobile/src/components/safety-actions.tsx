import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  REPORT_CATEGORIES,
  SAFETY_TEXT,
  reportNeedsReason,
  type ReportCategory,
  type SafetyContext,
} from "@sakini/shared";
import { font, makeStyles, radius, space } from "@/theme";
import { Button, Checkbox, Field, Notice, RadioRow, TextField, TextLink } from "./ui";
import { Text } from "./text";

type Mode = "idle" | "report" | "block";

/** 通報の内容（理由は「その他」のときだけ必須。空なら渡さない） */
export type ReportInput = { category: ReportCategory; reason?: string; block: boolean };

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/**
 * 通報とブロック（Web の components/safety-actions.tsx と同じ文言と流れ。提案・メッセージ・さがすで共通）。
 * 通報は種類を選び、くわしい内容は任意（「その他」のときは必須。設計判断 75）。
 * ブロックすると成立中のマッチは終了し、以後この相手とはペアになりません（さがすでは、お互いの一覧からも消える。
 * 設計判断 181）。
 */
export function SafetyActions({
  counterpartName,
  canBlock = true,
  context = "match",
  onReport,
  onBlock,
  onDone,
  leading,
}: {
  counterpartName: string;
  /** false のときは通報だけを出す（終了したマッチなど） */
  canBlock?: boolean;
  /** 出す場所（文言を出し分ける）。match：提案と本マッチング、discover：さがすの一覧 */
  context?: SafetyContext;
  onReport: (input: ReportInput) => Promise<void>;
  onBlock: () => Promise<void>;
  /** 通報・ブロックのあと。blocked はブロックしたか */
  onDone?: (result: { blocked: boolean }) => void;
  /** 「通報する」の前に並べる操作（さがすの「非表示にする」） */
  leading?: ReactNode;
}) {
  const styles = useStyles();
  const [mode, setMode] = useState<Mode>("idle");
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [reason, setReason] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function run(
    action: () => Promise<void>,
    doneMessage: string,
    fallback: string,
    blocked: boolean,
  ) {
    setPending(true);
    setError(null);
    try {
      await action();
      setDone(doneMessage);
      setMode("idle");
      onDone?.({ blocked });
    } catch (e) {
      setError(messageOf(e, fallback));
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return leading ? (
      <View style={styles.stack}>
        <Notice tone="ok">{done}</Notice>
        <View style={styles.links}>{leading}</View>
      </View>
    ) : (
      <Notice tone="ok">{done}</Notice>
    );
  }

  const block = canBlock && alsoBlock;
  const reasonRequired = category !== null && reportNeedsReason(category);
  const detail = reason.trim();
  const canSubmit = category !== null && (!reasonRequired || detail.length > 0);
  return (
    <View style={styles.stack} accessibilityLabel="通報とブロック">
      {mode === "idle" ? (
        <View style={styles.links}>
          {leading}
          <TextLink label={SAFETY_TEXT.report} onPress={() => setMode("report")} />
          {canBlock ? (
            <TextLink label={SAFETY_TEXT.block} onPress={() => setMode("block")} />
          ) : null}
        </View>
      ) : null}

      {mode === "report" ? (
        <View style={styles.box}>
          <Field label={SAFETY_TEXT.reportLegend(counterpartName)} help={SAFETY_TEXT.reportHelp}>
            <View style={styles.choices} accessibilityRole="radiogroup">
              {REPORT_CATEGORIES.map((c) => (
                <RadioRow
                  key={c.value}
                  label={c.label}
                  selected={category === c.value}
                  onPress={() => setCategory(c.value)}
                />
              ))}
            </View>
          </Field>
          <TextField
            label="くわしい内容"
            help={
              reasonRequired
                ? "「その他」のときは、どんなことがあったかを書いてください。"
                : "任意です。どんなことがあったかを書くと、運営が確かめやすくなります。"
            }
            value={reason}
            onChangeText={setReason}
            maxLength={2000}
            multiline
          />
          {canBlock ? (
            <Checkbox
              label={SAFETY_TEXT.alsoBlock[context]}
              checked={alsoBlock}
              onChange={setAlsoBlock}
            />
          ) : null}
          <Button
            variant="danger"
            loading={pending}
            disabled={!canSubmit}
            onPress={() => {
              if (category === null) return;
              void run(
                () => onReport({ category, ...(detail ? { reason: detail } : {}), block }),
                block ? SAFETY_TEXT.reportedAndBlocked : SAFETY_TEXT.reported,
                SAFETY_TEXT.reportFailed,
                block,
              );
            }}
          >
            {SAFETY_TEXT.report}
          </Button>
          <Button variant="text" disabled={pending} onPress={() => setMode("idle")}>
            {SAFETY_TEXT.cancel}
          </Button>
        </View>
      ) : null}

      {mode === "block" ? (
        <View style={styles.box}>
          <Text style={styles.body}>{SAFETY_TEXT.blockConfirm[context](counterpartName)}</Text>
          <Button
            variant="danger"
            loading={pending}
            onPress={() => void run(onBlock, SAFETY_TEXT.blocked, SAFETY_TEXT.blockFailed, true)}
          >
            {SAFETY_TEXT.block}
          </Button>
          <Button variant="text" disabled={pending} onPress={() => setMode("idle")}>
            {SAFETY_TEXT.cancel}
          </Button>
        </View>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  links: { flexDirection: "row", flexWrap: "wrap", columnGap: space.xl, rowGap: space.sm },
  box: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  choices: { gap: space.sm },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
}));

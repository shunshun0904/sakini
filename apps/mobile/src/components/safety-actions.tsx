import { useState } from "react";
import { View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { REPORT_CATEGORIES, reportNeedsReason, type ReportCategory } from "@sakini/shared";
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
 * 通報とブロック（Web の components/safety-actions.tsx と同じ文言と流れ）。
 * 通報は種類を選び、くわしい内容は任意（「その他」のときは必須。設計判断 75）。
 * ブロックすると成立中のマッチは終了し、以後この相手とはペアになりません。
 */
export function SafetyActions({
  counterpartName,
  canBlock = true,
  onReport,
  onBlock,
}: {
  counterpartName: string;
  /** false のときは通報だけを出す（終了したマッチなど） */
  canBlock?: boolean;
  onReport: (input: ReportInput) => Promise<void>;
  onBlock: () => Promise<void>;
}) {
  const styles = useStyles();
  const [mode, setMode] = useState<Mode>("idle");
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [reason, setReason] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function run(action: () => Promise<void>, doneMessage: string, fallback: string) {
    setPending(true);
    setError(null);
    try {
      await action();
      setDone(doneMessage);
      setMode("idle");
    } catch (e) {
      setError(messageOf(e, fallback));
    } finally {
      setPending(false);
    }
  }

  if (done) return <Notice tone="ok">{done}</Notice>;

  const block = canBlock && alsoBlock;
  const reasonRequired = category !== null && reportNeedsReason(category);
  const detail = reason.trim();
  const canSubmit = category !== null && (!reasonRequired || detail.length > 0);
  return (
    <View style={styles.stack} accessibilityLabel="通報とブロック">
      {mode === "idle" ? (
        <View style={styles.links}>
          <TextLink label="通報する" onPress={() => setMode("report")} />
          {canBlock ? <TextLink label="ブロックする" onPress={() => setMode("block")} /> : null}
        </View>
      ) : null}

      {mode === "report" ? (
        <View style={styles.box}>
          <Field
            label={`${counterpartName}さんを通報する理由`}
            help="運営だけが確認します。相手に通報したことは伝わりません。"
          >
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
              label="この方をブロックする（メッセージは終了し、今後ペアになりません）"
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
                block
                  ? "通報を受け付け、ブロックしました。運営が内容を確認します。"
                  : "通報を受け付けました。運営が内容を確認します。",
                "送信できませんでした。",
              );
            }}
          >
            通報する
          </Button>
          <Button variant="text" disabled={pending} onPress={() => setMode("idle")}>
            やめる
          </Button>
        </View>
      ) : null}

      {mode === "block" ? (
        <View style={styles.box}>
          <Text style={styles.body}>
            {counterpartName}
            さんをブロックしますか？メッセージは終了し、今後この方とはペアになりません。相手にブロックしたことは通知されません。
          </Text>
          <Button
            variant="danger"
            loading={pending}
            onPress={() =>
              void run(
                onBlock,
                "ブロックしました。今後この方とはペアになりません。",
                "ブロックできませんでした。",
              )
            }
          >
            ブロックする
          </Button>
          <Button variant="text" disabled={pending} onPress={() => setMode("idle")}>
            やめる
          </Button>
        </View>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  links: { flexDirection: "row", gap: space.xl },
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

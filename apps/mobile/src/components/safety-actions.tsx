import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { colors, font, radius, space } from "@/theme";
import { Button, Checkbox, Notice, TextField } from "./ui";

type Mode = "idle" | "report" | "block";

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/**
 * 通報とブロック（Web の components/safety-actions.tsx と同じ文言と流れ）。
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
  onReport: (reason: string, block: boolean) => Promise<void>;
  onBlock: () => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>("idle");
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
          <TextField
            label={`${counterpartName}さんを通報する理由`}
            help="運営だけが確認します。相手に通報したことは伝わりません。"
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
            disabled={!reason.trim()}
            onPress={() =>
              void run(
                () => onReport(reason.trim(), block),
                block
                  ? "通報を受け付け、ブロックしました。運営が内容を確認します。"
                  : "通報を受け付けました。運営が内容を確認します。",
                "送信できませんでした。",
              )
            }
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

function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={space.sm}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  links: { flexDirection: "row", gap: space.xl },
  link: { color: colors.muted, fontSize: font.small, textDecorationLine: "underline" },
  box: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
});

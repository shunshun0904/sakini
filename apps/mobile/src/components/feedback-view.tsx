import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { FEEDBACK_CATEGORIES, type FeedbackRequest } from "@sakini/shared";
import { space } from "@/theme";
import { Button, Field, Notice, RadioRow, TextField } from "./ui";

export type HomeFeedback = Extract<FeedbackRequest, { source: "home" }>;

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/** ご意見を送る（Web の /feedback と同じ。β版の声。設計判断 94） */
export function FeedbackView({
  onSend,
  onDone,
}: {
  onSend: (body: HomeFeedback) => Promise<void>;
  /** 送り終えたあと「ホームへ戻る」 */
  onDone: () => void;
}) {
  const [category, setCategory] = useState<HomeFeedback["category"] | null>(null);
  const [body, setBody] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    if (!category) return;
    setPending(true);
    setError(null);
    try {
      await onSend({ source: "home", category, body });
      setSent(true);
    } catch (e) {
      setError(messageOf(e, "送信できませんでした。"));
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    return (
      <View style={styles.stack}>
        <Notice tone="ok" title="送信しました">
          ご意見ありがとうございます。運営が読み、これからの改善に使います。
        </Notice>
        <Button variant="secondary" onPress={onDone}>
          ホームへ戻る
        </Button>
      </View>
    );
  }

  return (
    <View style={styles.stack}>
      <Field label="ご意見の種類">
        <View style={styles.options}>
          {FEEDBACK_CATEGORIES.map((c) => (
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
        label="内容"
        help="5〜1000文字"
        value={body}
        onChangeText={setBody}
        maxLength={1000}
        multiline
      />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button
        loading={pending}
        disabled={!category || body.trim().length < 5}
        onPress={() => void submit()}
      >
        送信する
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  options: { gap: space.sm },
});

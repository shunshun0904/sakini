import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { AFTER_MATCH_QUESTION, AFTER_MATCH_RATING_LABELS } from "@sakini/shared";
import { font, makeStyles, radius, space } from "@/theme";
import { Button, Notice, RadioRow, TextField } from "./ui";
import { Text } from "./text";

const RATINGS = [5, 4, 3, 2, 1] as const;

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/**
 * 本マッチングのあとの一言（Web の after-match-feedback.tsx と同じ。β版の声。設計判断 94）。
 * 1つの本マッチングにつき1回だけ聞く。「答えない」も記録し、次からは出さない
 */
export function AfterMatchFeedback({
  onSend,
}: {
  /** 答える（答えないときは rating が null） */
  onSend: (rating: number | null, body: string) => Promise<void>;
}) {
  const styles = useStyles();
  const [rating, setRating] = useState<number | null>(null);
  const [body, setBody] = useState("");
  const [done, setDone] = useState<"sent" | "skipped" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function send(value: number | null) {
    setPending(true);
    setError(null);
    try {
      await onSend(value, value === null ? "" : body);
      setDone(value === null ? "skipped" : "sent");
    } catch (e) {
      setError(messageOf(e, "送信できませんでした。"));
    } finally {
      setPending(false);
    }
  }

  if (done === "skipped") return null;
  if (done === "sent") {
    return (
      <Notice tone="ok" title="ありがとうございました">
        いただいた声は、AIマッチングをよくするのに使います。
      </Notice>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.kicker}>ひとことアンケート</Text>
      <Text style={styles.question} accessibilityRole="header">
        {AFTER_MATCH_QUESTION}
      </Text>
      <View style={styles.options} accessibilityRole="radiogroup">
        {RATINGS.map((value) => (
          <RadioRow
            key={value}
            label={AFTER_MATCH_RATING_LABELS[value]}
            selected={rating === value}
            onPress={() => setRating(value)}
          />
        ))}
      </View>
      {rating !== null ? (
        <TextField
          label="よければ、ひとこと（任意）"
          value={body}
          onChangeText={setBody}
          maxLength={500}
          multiline
        />
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button loading={pending} disabled={rating === null} onPress={() => void send(rating)}>
        送る
      </Button>
      <Button variant="text" disabled={pending} onPress={() => void send(null)}>
        答えない
      </Button>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  kicker: { color: colors.brandStrong, fontSize: font.small, fontWeight: "700" },
  question: { color: colors.ink, fontSize: font.body, fontWeight: "700", lineHeight: 22 },
  options: { gap: space.sm },
}));

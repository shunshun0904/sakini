import { useState } from "react";
import { View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { END_MATCH_TEXT } from "@sakini/shared";
import { font, makeStyles, radius, space } from "@/theme";
import { Button, Notice, TextLink } from "./ui";
import { Text } from "./text";

/**
 * 本マッチングを終える（Web の components/end-match.tsx と同じ文言と流れ。設計判断 81）。確かめてから終える。
 * 終えたことの表示は、画面を読み直して終了の表示になったあとも残す
 */
export function EndMatchAction({
  counterpartName,
  closed,
  onEnd,
}: {
  counterpartName: string;
  /** すでに終わっている（お相手が終えた・ブロックしたときも）。終えたあとの表示のほかは出さない */
  closed: boolean;
  onEnd: () => Promise<void>;
}) {
  const styles = useStyles();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      await onEnd();
      setDone(true);
      setConfirming(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : END_MATCH_TEXT.failed);
    } finally {
      setPending(false);
    }
  }

  if (done) return <Notice tone="ok">{END_MATCH_TEXT.done}</Notice>;
  if (closed) return null;
  return (
    <View style={styles.stack} accessibilityLabel={END_MATCH_TEXT.action}>
      {confirming ? (
        <View style={styles.box}>
          <Text style={styles.body}>{END_MATCH_TEXT.confirm(counterpartName)}</Text>
          <Text style={styles.note}>{END_MATCH_TEXT.note}</Text>
          <Button variant="danger" loading={pending} onPress={() => void submit()}>
            {END_MATCH_TEXT.submit}
          </Button>
          <Button variant="text" disabled={pending} onPress={() => setConfirming(false)}>
            やめる
          </Button>
        </View>
      ) : (
        <TextLink label={END_MATCH_TEXT.action} onPress={() => setConfirming(true)} />
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.md },
  box: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  note: { color: colors.muted, fontSize: font.small, lineHeight: 18 },
}));

import { ApiError } from "@sakini/api-client";
import {
  toggleVoiceRequestChoice,
  VOICE_REQUEST_CHOICES,
  VOICE_REQUEST_MAX_LENGTH,
  VOICE_REQUEST_TEXT,
  type VoiceRequestItem,
} from "@sakini/shared";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";
import { Button, Card, Chip, Muted, Notice, TextField } from "./ui";

/**
 * 「私らしくない」（Web の components/voice-request.tsx と同じ。設計判断 251）。自分のAIの発言の下に置き、
 * 押すと「こう言ってほしい」の1行の欄を開く。欄の上には、よくある希望を選ぶだけのボタンを置く
 * （設計判断 260）。onSubmit は、保存できなければ例外を投げる
 */
export function VoiceRequestAction({
  content,
  saved,
  onSubmit,
}: {
  content: string;
  /** この発言に、もう希望を残しているか */
  saved: boolean;
  onSubmit: (request: string) => Promise<void>;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    if (text.trim().length === 0) {
      setError(VOICE_REQUEST_TEXT.empty);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onSubmit(text);
      setDone(true);
      setOpen(false);
    } catch (e) {
      setError(
        e instanceof ApiError ? (e.details?.request ?? e.message) : VOICE_REQUEST_TEXT.failed,
      );
    } finally {
      setPending(false);
    }
  }

  if (done || (saved && !open)) {
    return (
      <Text style={styles.note} accessibilityLiveRegion="polite">
        {done ? VOICE_REQUEST_TEXT.done : VOICE_REQUEST_TEXT.saved}
      </Text>
    );
  }
  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={VOICE_REQUEST_TEXT.openLabel(content)}
        hitSlop={8}
        onPress={() => setOpen(true)}
        style={styles.open}
      >
        <Text style={styles.openText}>{VOICE_REQUEST_TEXT.open}</Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.box}>
      <View style={styles.choices} accessibilityLabel={VOICE_REQUEST_TEXT.choicesLabel}>
        {VOICE_REQUEST_CHOICES.map((choice) => {
          const next = toggleVoiceRequestChoice(text, choice);
          return (
            <Chip
              key={choice.label}
              label={choice.label}
              selected={text.includes(choice.request)}
              disabled={next === null}
              onPress={() => {
                if (next === null) return;
                setText(next);
                setError(null);
              }}
            />
          );
        })}
      </View>
      <TextField
        label={VOICE_REQUEST_TEXT.label}
        help={VOICE_REQUEST_TEXT.help}
        placeholder={VOICE_REQUEST_TEXT.placeholder}
        value={text}
        onChangeText={setText}
        maxLength={VOICE_REQUEST_MAX_LENGTH}
      />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button variant="secondary" loading={pending} onPress={() => void submit()}>
        {VOICE_REQUEST_TEXT.submit}
      </Button>
      <Button variant="text" disabled={pending} onPress={() => setOpen(false)}>
        {VOICE_REQUEST_TEXT.cancel}
      </Button>
    </View>
  );
}

/** あなたのAIに伝えた希望の一覧（あなたのAIの画面）。本人がいつでも消せる */
export function VoiceRequestList({
  items,
  onRemove,
}: {
  items: readonly VoiceRequestItem[];
  /** 消せなければ例外を投げる */
  onRemove: (id: string) => Promise<void>;
}) {
  const styles = useStyles();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = items.filter((item) => !removed.has(item.id));
  if (shown.length === 0) return null;

  async function remove(id: string) {
    setRemoving(true);
    setError(null);
    try {
      await onRemove(id);
      setRemoved((prev) => new Set([...prev, id]));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : VOICE_REQUEST_TEXT.failed);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Card>
      <Text style={styles.title} accessibilityRole="header">
        {VOICE_REQUEST_TEXT.listTitle}
      </Text>
      <Muted>{VOICE_REQUEST_TEXT.listNote}</Muted>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {shown.map((item) => (
        <View key={item.id} style={styles.row}>
          <Text style={styles.request}>{item.request}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={VOICE_REQUEST_TEXT.removeLabel(item.request)}
            accessibilityState={{ disabled: removing }}
            disabled={removing}
            hitSlop={8}
            onPress={() => void remove(item.id)}
            style={styles.remove}
          >
            <Text style={styles.removeText}>{VOICE_REQUEST_TEXT.remove}</Text>
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  note: { color: colors.muted, fontSize: 12, textAlign: "right" },
  open: { alignSelf: "flex-end", minHeight: 32, justifyContent: "center" },
  openText: { color: colors.muted, fontSize: 12, textDecorationLine: "underline" },
  box: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  title: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  request: { flex: 1, minWidth: 0, color: colors.ink, fontSize: font.body, fontWeight: "700" },
  remove: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.sm },
  removeText: { color: colors.muted, fontSize: font.small, textDecorationLine: "underline" },
}));

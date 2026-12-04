import { useState } from "react";
import { View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  AI_REPORT_CATEGORIES,
  type AiReportCategory,
  type AiReportRequest,
  type AiReportTarget,
} from "@sakini/shared";
import { makeStyles, radius, space } from "@/theme";
import { Button, Field, Notice, RadioRow, TextField, TextLink } from "./ui";

/**
 * AI が作った内容の報告（Web の components/ai-report.tsx と同じ文言と流れ。設計判断 74）。
 * Google Play の AI 生成コンテンツのポリシー：アプリから出ずに、不快な内容を報告できること。
 * AIどうしの会話・お相手の自己紹介・あなたのAIの設定とサンプル会話・AIとの会話の返事の下に置く
 */
export function AiReportAction({
  target,
  onSubmit,
  label = "AI の内容を報告する",
  align = "left",
}: {
  target: AiReportTarget;
  onSubmit: (request: AiReportRequest) => Promise<void>;
  /** 報告を開くボタンの文言（AIとの会話の返事では「この返事を報告する」） */
  label?: string;
  /** 報告を開くボタンを置く側（右の吹き出しの下では右に寄せる。開いた欄は幅いっぱい） */
  align?: "left" | "right";
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<AiReportCategory | null>(null);
  const [detail, setDetail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    if (category === null) return;
    setPending(true);
    setError(null);
    try {
      const text = detail.trim();
      await onSubmit({ ...target, category, ...(text ? { detail: text } : {}) });
      setDone(true);
      setOpen(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "送信できませんでした。");
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return <Notice tone="ok">報告を受け付けました。運営が確認し、AI の改善に使います。</Notice>;
  }
  if (!open) {
    const link = <TextLink label={label} onPress={() => setOpen(true)} />;
    return align === "right" ? <View style={styles.right}>{link}</View> : link;
  }
  return (
    <View style={styles.box}>
      <Field
        label="AI の内容を報告する理由"
        help="不快な内容や、事実と違う内容を知らせてください。運営だけが確認します。"
      >
        <View style={styles.choices} accessibilityRole="radiogroup">
          {AI_REPORT_CATEGORIES.map((c) => (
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
        help="任意です。"
        value={detail}
        onChangeText={setDetail}
        maxLength={1000}
        multiline
      />
      <Button
        variant="danger"
        loading={pending}
        disabled={category === null}
        onPress={() => void submit()}
      >
        報告する
      </Button>
      <Button variant="text" disabled={pending} onPress={() => setOpen(false)}>
        やめる
      </Button>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  box: {
    gap: space.md,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  choices: { gap: space.sm },
  right: { alignSelf: "flex-end" },
}));

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { EMAIL_CHANGE_TEXT, emailChangeErrorText, emailChangeRequestSchema } from "@sakini/shared";
import { space } from "@/theme";
import { Button, Card, Notice, TextField } from "./ui";

/**
 * メールアドレスの変更（Web の settings/email-change.tsx と同じ文言と流れ。設計判断 82）。
 * 新しいメールアドレスに確認のメールを送る。メールのボタンを押すと変わる（ブラウザで開く）
 */
export function EmailChange({
  currentEmail,
  pendingEmail,
  onChange,
}: {
  currentEmail: string | null;
  /** 確認を待っている新しいメールアドレス */
  pendingEmail: string | null;
  /** 確認のメールを送る。送れなかったら、理由の文言を持つ例外を投げる */
  onChange: (email: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit() {
    const parsed = emailChangeRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "メールアドレスの形式が正しくありません");
      return;
    }
    if (parsed.data.email === currentEmail?.toLowerCase()) {
      setError(EMAIL_CHANGE_TEXT.same);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onChange(parsed.data.email);
      setSentTo(parsed.data.email);
      setEmail("");
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : emailChangeErrorText({}));
    } finally {
      setPending(false);
    }
  }

  const waiting = sentTo ?? pendingEmail;
  return (
    <View style={styles.stack}>
      {sentTo ? <Notice tone="ok">{EMAIL_CHANGE_TEXT.sent(sentTo)}</Notice> : null}
      {!sentTo && waiting ? <Notice>{EMAIL_CHANGE_TEXT.pending(waiting)}</Notice> : null}
      {open ? (
        <Card>
          <TextField
            label={EMAIL_CHANGE_TEXT.label}
            help={EMAIL_CHANGE_TEXT.help}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
          />
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <Button loading={pending} disabled={!email.trim()} onPress={() => void submit()}>
            {EMAIL_CHANGE_TEXT.submit}
          </Button>
          <Button variant="text" disabled={pending} onPress={() => setOpen(false)}>
            やめる
          </Button>
        </Card>
      ) : (
        <Button variant="secondary" onPress={() => setOpen(true)}>
          メールアドレスを変更する
        </Button>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
});

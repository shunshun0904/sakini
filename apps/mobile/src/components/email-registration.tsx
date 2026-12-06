import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  EMAIL_REGISTRATION_TEXT,
  emailChangeRequestSchema,
  emailRegistrationErrorText,
} from "@sakini/shared";
import { space } from "@/theme";
import { Button, Card, Muted, Notice, TextField, Title } from "./ui";

/** 登録が済んだかを確かめた結果 */
export type EmailCheckResult = "registered" | "notYet";

/**
 * メールアドレスの登録（Web の /onboarding/email と同じ文言と流れ。設計判断 211）。
 * LINE・X など、メールアドレスを受け取れないログインで入った人が、登録の手続きの最初に使う。
 * 入力したメールアドレスに確認のメールを送る。メールのボタン（ブラウザで開く）を押すと登録が済む。
 * アプリに戻ったら「登録を確かめる」で読み直し、済んでいれば次の画面へ移る。
 * warning は見出しの下に出す（前回と違う方法でログインしたときの注意。設計判断 216）
 */
export function EmailRegistrationView({
  pendingEmail,
  onSubmit,
  onCheck,
  onOpenSettings,
  onSignOut,
  warning,
}: {
  /** 確認を待っているメールアドレス（Supabase の user.new_email） */
  pendingEmail: string | null;
  /** 確認のメールを送る。送れなかったら、理由の文言を持つ例外を投げる */
  onSubmit: (email: string) => Promise<void>;
  /** 登録が済んだかを読み直す。済んでいれば、画面が次へ移る */
  onCheck: () => Promise<EmailCheckResult>;
  /** 設定を開く（退会はここから） */
  onOpenSettings: () => void;
  onSignOut: () => void;
  /** 見出しのすぐ下に出す注意（前回と違う方法でログインしたとき。設計判断 216） */
  warning?: ReactNode;
}) {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkMessage, setCheckMessage] = useState<string | null>(null);

  async function submit() {
    const parsed = emailChangeRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "メールアドレスの形式が正しくありません");
      return;
    }
    setPending(true);
    setError(null);
    setCheckMessage(null);
    try {
      await onSubmit(parsed.data.email);
      setSentTo(parsed.data.email);
      setEmail("");
    } catch (e) {
      setError(e instanceof Error ? e.message : emailRegistrationErrorText({}));
    } finally {
      setPending(false);
    }
  }

  async function check() {
    setChecking(true);
    setCheckMessage(null);
    try {
      const result = await onCheck();
      if (result === "notYet") setCheckMessage(EMAIL_REGISTRATION_TEXT.notYet);
    } catch {
      setCheckMessage("確かめられませんでした。電波の良いところで、もう一度お試しください。");
    } finally {
      setChecking(false);
    }
  }

  const waiting = sentTo ?? pendingEmail;
  return (
    <View style={styles.stack}>
      <Title title={EMAIL_REGISTRATION_TEXT.title} lead={EMAIL_REGISTRATION_TEXT.lead} />
      {warning}
      {sentTo ? <Notice tone="ok">{EMAIL_REGISTRATION_TEXT.sent(sentTo)}</Notice> : null}
      {!sentTo && waiting ? <Notice>{EMAIL_REGISTRATION_TEXT.pending(waiting)}</Notice> : null}
      {waiting ? (
        <>
          {checkMessage ? <Notice tone="warn">{checkMessage}</Notice> : null}
          <Button loading={checking} onPress={() => void check()}>
            {EMAIL_REGISTRATION_TEXT.check}
          </Button>
        </>
      ) : null}
      <Card>
        <TextField
          label={EMAIL_REGISTRATION_TEXT.label}
          help={EMAIL_REGISTRATION_TEXT.help}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
        />
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button
          variant={waiting ? "secondary" : "primary"}
          loading={pending}
          disabled={!email.trim()}
          onPress={() => void submit()}
        >
          {EMAIL_REGISTRATION_TEXT.submit}
        </Button>
      </Card>
      <Muted>{EMAIL_REGISTRATION_TEXT.leave}</Muted>
      <Button variant="secondary" onPress={onOpenSettings}>
        設定を開く
      </Button>
      <Button variant="text" onPress={onSignOut}>
        {EMAIL_REGISTRATION_TEXT.signOut}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
});

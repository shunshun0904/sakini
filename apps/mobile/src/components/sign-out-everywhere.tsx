import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { SIGN_OUT_ALL_TEXT } from "@sakini/shared";
import { space } from "@/theme";
import { HelpLink } from "./help-link";
import { Button, Muted, Notice, SectionTitle } from "./ui";

/** すべての端末からログアウトする欄（Web の設定と同じ文言。設計判断 238） */
export function SignOutEverywhere({ onSubmit }: { onSubmit: () => Promise<boolean> }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit() {
    setPending(true);
    setFailed(false);
    const done = await onSubmit().catch(() => false);
    if (!done) setFailed(true);
    setPending(false);
  }

  return (
    <View style={styles.stack}>
      <SectionTitle>{SIGN_OUT_ALL_TEXT.title}</SectionTitle>
      <Muted>{SIGN_OUT_ALL_TEXT.description}</Muted>
      <HelpLink to="sign-out-all" label={SIGN_OUT_ALL_TEXT.title} />
      {failed ? <Notice tone="danger">{SIGN_OUT_ALL_TEXT.failed}</Notice> : null}
      <Button variant="secondary" loading={pending} onPress={() => void submit()}>
        {SIGN_OUT_ALL_TEXT.submit}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
});

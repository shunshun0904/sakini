import { LAST_LOGIN_TEXT, type LoginMethod } from "@sakini/shared";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";
import { Button, Notice } from "./ui";

/**
 * 前回のログインの方法の印（Web の /login と同じ。設計判断 216）。
 * marked のときだけ、中身（メールアドレスの欄・ボタン）の上に「前回のログイン」の札を付ける。ボタンの並びは変えない
 */
export function LastLoginMark({ marked, children }: { marked: boolean; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.mark}>
      {marked ? (
        <View style={styles.badgeRow}>
          <View style={styles.badge}>
            <Text style={styles.badgeLabel}>{LAST_LOGIN_TEXT.badge}</Text>
          </View>
        </View>
      ) : null}
      {children}
    </View>
  );
}

/**
 * 前回と違う方法でログインし、新しいアカウントの登録を始めたときの注意（同意の画面・メールアドレスの登録の画面。
 * Web と同じ文言。設計判断 216）。ボタンでログアウトし、前の方法でログインし直してもらう
 */
export function OtherAccountNotice({
  previous,
  onSwitchBack,
}: {
  previous: LoginMethod;
  /** ログアウトして、前回のログインを前の方法に戻す */
  onSwitchBack: () => Promise<void>;
}) {
  const styles = useStyles();
  const [pending, setPending] = useState(false);

  async function switchBack() {
    setPending(true);
    try {
      await onSwitchBack();
    } catch {
      // ログアウトできなければ、この画面と注意をそのまま残す
    } finally {
      setPending(false);
    }
  }

  return (
    <View style={styles.otherAccount}>
      <Notice tone="warn">{LAST_LOGIN_TEXT.otherAccount(previous)}</Notice>
      <Button variant="secondary" loading={pending} onPress={() => void switchBack()}>
        {LAST_LOGIN_TEXT.switchBack(previous)}
      </Button>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  mark: { gap: space.xs },
  badgeRow: { alignItems: "center" },
  // Web の札（ティールの地に白い太字の小さな丸い札）と同じ
  badge: {
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  badgeLabel: { color: colors.white, fontSize: font.small - 1, fontWeight: "700" },
  otherAccount: { gap: space.sm },
}));

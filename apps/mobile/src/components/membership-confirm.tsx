import { MEMBERSHIP_CONFIRM_TEXT, membershipTermItems } from "@sakini/shared";
import { View } from "react-native";
import { Button } from "@/components/ui";
import { font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";

/**
 * 有料会員の申し込みの最終確認（特定商取引法 第12条の6。設計判断 110）。
 * Google Play の購入の画面に移る前に、申し込みの内容（内容・料金・支払いの方法と時期・使える時期・解約・取り消しと返金）を出す。
 * 文言は Web の最終確認画面と同じ決まり（membershipTermItems）。支払いへ行き着く Web へのリンクは置かない（設計判断 70）
 */
export function MembershipConfirm({
  price,
  busy,
  onConfirm,
  onCancel,
}: {
  /** Google Play が出す月の料金（税込み） */
  price: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const items = membershipTermItems("google_play", { price });
  return (
    <View style={styles.box} accessibilityLabel="お申し込みの内容">
      <Text style={styles.title} accessibilityRole="header">
        {MEMBERSHIP_CONFIRM_TEXT.title}
      </Text>
      <Text style={styles.lead}>{MEMBERSHIP_CONFIRM_TEXT.lead}</Text>
      {items.map((item) => (
        <View key={item.label} style={styles.item}>
          <Text style={styles.label}>{item.label}</Text>
          <Text style={styles.body}>{item.body}</Text>
        </View>
      ))}
      <Button onPress={onConfirm} loading={busy}>
        {MEMBERSHIP_CONFIRM_TEXT.googlePlayButton}
      </Button>
      <Text style={styles.note}>{MEMBERSHIP_CONFIRM_TEXT.googlePlayNote}</Text>
      <Button variant="text" onPress={onCancel} disabled={busy}>
        申し込まずに戻る
      </Button>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  box: {
    alignSelf: "stretch",
    gap: space.sm,
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space.lg,
  },
  title: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  lead: { color: colors.muted, fontSize: font.small },
  item: { gap: 2, borderTopColor: colors.line, borderTopWidth: 1, paddingTop: space.sm },
  label: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
  note: { color: colors.muted, fontSize: font.small },
}));

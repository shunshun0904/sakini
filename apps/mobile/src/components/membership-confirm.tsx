import {
  MEMBERSHIP_CONFIRM_TEXT,
  formatYen,
  membershipPlan,
  membershipPlanName,
  membershipTermItems,
  type MembershipPlanMonths,
} from "@sakini/shared";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui";
import { font, makeStyles, radius, space } from "@/theme";
import { Text } from "./text";

type Plan = {
  months: MembershipPlanMonths;
  /** Google Play が出す料金（税込み。料金の一覧と同じ額のプランだけが来る） */
  price: string;
};

/**
 * 有料会員の申し込みの最終確認（特定商取引法 第12条の6。設計判断 110）。
 * Google Play の購入の画面に移る前に、申し込みの内容（内容・料金・支払いの方法と時期・使える時期・解約・取り消しと返金）を出す。
 * プランは月額と3・6・12か月（設計判断 131）で、選んだプランの内容を出す。
 * 文言は Web の最終確認画面と同じ決まり（membershipTermItems）。支払いへ行き着く Web へのリンクは置かない（設計判断 70）
 */
export function MembershipConfirm({
  plans,
  selectedMonths,
  onSelect,
  busy,
  onConfirm,
  onCancel,
}: {
  plans: Plan[];
  selectedMonths: MembershipPlanMonths;
  onSelect: (months: MembershipPlanMonths) => void;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const selected = plans.find((plan) => plan.months === selectedMonths) ?? plans[0];
  if (!selected) return null;
  const items = membershipTermItems("google_play", {
    months: selected.months,
    price: selected.price,
  });
  return (
    <View style={styles.box} accessibilityLabel="お申し込みの内容">
      <Text style={styles.title} accessibilityRole="header">
        {MEMBERSHIP_CONFIRM_TEXT.title}
      </Text>
      <Text style={styles.lead}>{MEMBERSHIP_CONFIRM_TEXT.lead}</Text>
      {plans.length > 1 ? (
        <View
          style={styles.plans}
          accessibilityRole="radiogroup"
          accessibilityLabel={MEMBERSHIP_CONFIRM_TEXT.planLegend}
        >
          <Text style={styles.label}>{MEMBERSHIP_CONFIRM_TEXT.planLegend}</Text>
          <View style={styles.planGrid}>
            {plans.map((plan) => {
              const checked = plan.months === selected.months;
              const perMonth = formatYen(membershipPlan(plan.months).perMonthYen);
              return (
                <Pressable
                  key={plan.months}
                  accessibilityRole="radio"
                  accessibilityState={{ checked, disabled: busy }}
                  accessibilityLabel={`${membershipPlanName(plan.months)}、${plan.price}`}
                  disabled={busy}
                  onPress={() => onSelect(plan.months)}
                  style={[styles.plan, checked ? styles.planChecked : null]}
                >
                  <Text style={styles.planName}>{membershipPlanName(plan.months)}</Text>
                  <Text style={styles.planPrice}>
                    {plan.months === 1
                      ? `月額 ${plan.price}`
                      : `${plan.price}（1か月あたり ${perMonth}）`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.note}>料金はどれも税込みです。</Text>
        </View>
      ) : null}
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
  plans: { gap: space.xs },
  planGrid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  plan: {
    flexBasis: "47%",
    flexGrow: 1,
    gap: 2,
    borderColor: colors.line,
    borderWidth: 2,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: colors.surface,
  },
  planChecked: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  planName: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  planPrice: { color: colors.ink, fontSize: font.small },
  item: { gap: 2, borderTopColor: colors.line, borderTopWidth: 1, paddingTop: space.sm },
  label: { color: colors.ink, fontSize: font.small, fontWeight: "700" },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 20 },
  note: { color: colors.muted, fontSize: font.small },
}));

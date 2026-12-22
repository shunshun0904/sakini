import {
  CONSENT_ITEMS,
  PATHS,
  TERMS_CHANGE_SUMMARY,
  emptyAgreements,
  type AppWebPage,
  type ConsentItemId,
} from "@sakini/shared";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { font, makeStyles, radius, space } from "@/theme";
import { OnboardingSteps } from "./onboarding-steps";
import { Button, Checkbox, Notice, TextField, Title } from "./ui";
import { Text } from "./text";

/** 同意できなかったときの文言（招待コードの欄の誤りと、それ以外） */
export type ConsentError = { inviteCode?: string; message?: string };

const LINKS: Partial<Record<ConsentItemId, { page: AppWebPage; label: string }>> = {
  terms: { page: PATHS.terms, label: "利用規約を読む" },
  privacy: { page: PATHS.privacy, label: "プライバシーポリシーを読む" },
};

/**
 * 同意の画面の中身（Web の /onboarding/consent と同じ項目と文言）。
 * 規約の改定で同意し直すときは、招待コードの欄を出さない。
 * warning は見出しの下に出す（前回と違う方法でログインしたときの注意。設計判断 216）
 */
export function ConsentView({
  isRenewal,
  initialInviteCode = "",
  notice,
  warning,
  onOpenPage,
  onSubmit,
}: {
  isRenewal: boolean;
  /** 招待リンクでアプリを開いたときのコード（設計判断 99） */
  initialInviteCode?: string;
  /** 見出しの下に出す案内（同意の画面を開いている間に、規約が改定されたときなど） */
  notice?: string;
  /** 見出しのすぐ下に出す注意（前回と違う方法でログインしたとき。設計判断 216） */
  warning?: ReactNode;
  onOpenPage: (page: AppWebPage) => void;
  /** 同意を送る。うまくいけば null（画面は呼ぶ側が移す） */
  onSubmit: (inviteCode: string) => Promise<ConsentError | null>;
}) {
  const styles = useStyles();
  const [checked, setChecked] = useState<Record<ConsentItemId, boolean>>(emptyAgreements);
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [error, setError] = useState<ConsentError | null>(null);
  const [pending, setPending] = useState(false);
  const allChecked = Object.values(checked).every(Boolean);

  async function submit() {
    if (!allChecked) return;
    setPending(true);
    setError(null);
    const problem = await onSubmit(isRenewal ? "" : inviteCode.trim());
    if (problem) {
      setError(problem);
      setPending(false);
    }
  }

  return (
    <View style={styles.stack}>
      <OnboardingSteps current="consent" />
      <Title
        title={isRenewal ? "規約が改定されました" : "はじめに、ご確認ください"}
        lead="Sakiniでは、「あなたのAI」があなたの代わりにお相手のAIと先に会話します。次の内容を確認し、すべてに同意してください。"
      />
      {isRenewal ? <Notice>今回の主な変更：{TERMS_CHANGE_SUMMARY}</Notice> : null}
      {warning}
      {notice ? <Notice>{notice}</Notice> : null}
      {CONSENT_ITEMS.map((item) => {
        const link = LINKS[item.id];
        return (
          <View key={item.id} style={[styles.item, checked[item.id] ? styles.itemOn : null]}>
            <Checkbox
              tone="brand"
              label={item.label}
              description={item.description}
              checked={checked[item.id]}
              onChange={(value) => setChecked((prev) => ({ ...prev, [item.id]: value }))}
            />
            {link ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={link.label}
                onPress={() => onOpenPage(link.page)}
                hitSlop={space.sm}
                style={styles.link}
              >
                <Text style={styles.linkLabel}>{link.label}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {isRenewal ? null : (
        <TextField
          label="招待コード（お持ちの方）"
          help="友だちから招待コードを聞いている方は入れてください。"
          value={inviteCode}
          onChangeText={setInviteCode}
          maxLength={12}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          placeholder="例：ABCD2345"
          error={error?.inviteCode ?? null}
        />
      )}
      {error?.message ? <Notice tone="danger">{error.message}</Notice> : null}
      <Button onPress={() => void submit()} disabled={!allChecked} loading={pending}>
        同意して次へ
      </Button>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  item: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  itemOn: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  link: { alignSelf: "flex-start", marginLeft: 36 },
  linkLabel: {
    color: colors.brandStrong,
    fontSize: font.small,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
}));

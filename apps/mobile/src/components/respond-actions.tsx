import { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import { LIKENESS_RATING_LABELS, type ProposalRespondResponse } from "@sakini/shared";
import { font, makeStyles, radius, space } from "@/theme";
import { Avatar } from "./photo";
import { Button, Notice } from "./ui";
import { Text } from "./text";

const RATINGS = [5, 4, 3, 2, 1] as const;
export type Decision = "accepted" | "declined";

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/**
 * 画面下の「見送る／いいね」と、送る前の本人らしさの評価（Web の proposals/[id]/respond-actions.tsx と同じ）。
 * 双方が「いいね」したら本マッチング成立の画面を出す。
 */
export function RespondActions({
  counterpartName,
  counterpartPhotoUrl,
  myName,
  myPhotoUrl,
  expiresLabel,
  onRespond,
  onDone,
  onOpenChat,
}: {
  counterpartName: string;
  counterpartPhotoUrl: string | null;
  myName: string;
  myPhotoUrl: string | null;
  expiresLabel: string;
  onRespond: (decision: Decision, likenessRating: number) => Promise<ProposalRespondResponse>;
  /** 返事を送り終えたとき（画面を読み直す） */
  onDone: () => void;
  /** 本マッチングのやり取りを開く */
  onOpenChat: (matchId: string) => void;
}) {
  const styles = useStyles();
  const [decision, setDecision] = useState<Decision | null>(null);
  // 評価の画面の文言は、開いたときの答えのまま出す（閉じていく間に「見送る」の文言へ変わらないように）
  const [shown, setShown] = useState<Decision>("accepted");
  const [rating, setRating] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 本マッチングが成立したら、その id（お祝いの画面を出す） */
  const [matchedId, setMatchedId] = useState<string | null>(null);

  function open(next: Decision) {
    setShown(next);
    setDecision(next);
  }

  function close() {
    setDecision(null);
    setError(null);
  }

  /** お祝いの画面を閉じて、画面を読み直す */
  function later() {
    setMatchedId(null);
    onDone();
  }

  async function submit() {
    if (!decision || rating === null) return;
    setPending(true);
    setError(null);
    try {
      const result = await onRespond(decision, rating);
      if (result.status === "expired") {
        setError("回答の期限を過ぎていました。");
        onDone();
        return;
      }
      setDecision(null);
      if (result.matchId) setMatchedId(result.matchId);
      else onDone();
    } catch (e) {
      setError(messageOf(e, "送れませんでした。もう一度お試しください。"));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <View style={styles.bar}>
        <View style={styles.barButtons}>
          <Pressable
            accessibilityRole="button"
            onPress={() => open("declined")}
            style={({ pressed }) => [styles.pass, pressed && styles.pressed]}
          >
            <Text style={styles.passLabel}>見送る</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="いいね"
            onPress={() => open("accepted")}
            style={({ pressed }) => [styles.like, pressed && styles.pressed]}
          >
            <Text style={styles.likeLabel}>♥ いいね</Text>
          </Pressable>
        </View>
        <Text style={styles.expires}>回答期限：{expiresLabel}</Text>
      </View>

      <Modal visible={decision !== null} transparent animationType="slide" onRequestClose={close}>
        <Pressable style={styles.overlay} onPress={close} accessibilityLabel="閉じる">
          <Pressable style={styles.sheet} onPress={() => undefined} accessibilityViewIsModal>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {shown === "accepted" ? "いいねを送る前に" : "見送る前に"}
            </Text>
            <View style={styles.question}>
              <Text style={styles.legend}>
                この会話のあなたのAIは、どのくらいあなたらしかったですか？
              </Text>
              <Text style={styles.help}>AIを改善するために使います。お相手には伝わりません。</Text>
            </View>
            <View accessibilityRole="radiogroup" style={styles.options}>
              {RATINGS.map((value) => {
                const label = `${value}：${LIKENESS_RATING_LABELS[value]}`;
                const checked = rating === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => setRating(value)}
                    style={[styles.option, checked && styles.optionChecked]}
                  >
                    <View style={[styles.dot, checked && styles.dotChecked]} />
                    <Text style={styles.optionLabel}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Button
              variant={shown === "accepted" ? "primary" : "secondary"}
              loading={pending}
              disabled={rating === null}
              onPress={() => void submit()}
            >
              {shown === "accepted" ? "いいねを送る" : "見送る"}
            </Button>
            <Button variant="text" disabled={pending} onPress={close}>
              やめる
            </Button>
            {error ? <Notice tone="danger">{error}</Notice> : null}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={matchedId !== null} animationType="fade" onRequestClose={later}>
        <View style={styles.celebration}>
          <View style={styles.pair}>
            <Avatar name={myName} url={myPhotoUrl} size={104} ring />
            <View style={styles.heart}>
              <Text style={styles.heartLabel}>♥</Text>
            </View>
            <Avatar name={counterpartName} url={counterpartPhotoUrl} size={104} ring />
          </View>
          <Text style={styles.matchedTitle} accessibilityRole="header">
            本マッチングしました！
          </Text>
          <Text style={styles.matchedBody}>
            {counterpartName}さんも、あなたに「いいね」しました。
          </Text>
          <Text style={styles.matchedBody}>さっそくメッセージを送ってみましょう。</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const id = matchedId;
              setMatchedId(null);
              if (id) onOpenChat(id);
              onDone();
            }}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Text style={styles.closeLabel}>メッセージを送る</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={later}
            style={({ pressed }) => [styles.laterButton, pressed && styles.pressed]}
          >
            <Text style={styles.laterLabel}>あとで</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  bar: {
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    gap: space.xs,
  },
  barButtons: { flexDirection: "row", gap: space.md },
  pass: {
    flex: 1,
    height: 56,
    borderRadius: radius.pill,
    borderColor: colors.line,
    borderWidth: 1,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  passLabel: { color: colors.ink, fontSize: font.lead, fontWeight: "700" },
  like: {
    flex: 1.6,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  likeLabel: { color: colors.white, fontSize: font.lead, fontWeight: "700" },
  pressed: { opacity: 0.7 },
  expires: { color: colors.muted, fontSize: 11, textAlign: "center" },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(44,49,53,0.4)" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    paddingBottom: space.xxl,
    gap: space.lg,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
  },
  sheetTitle: { color: colors.ink, fontSize: 18, fontWeight: "800" },
  question: { gap: space.xs },
  legend: { color: colors.ink, fontSize: font.body, fontWeight: "700", lineHeight: 22 },
  help: { color: colors.muted, fontSize: font.small, lineHeight: 19 },
  options: { gap: space.sm },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 48,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderColor: colors.line,
    borderWidth: 1,
  },
  optionChecked: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.muted,
  },
  dotChecked: { borderColor: colors.brand, borderWidth: 6 },
  optionLabel: { color: colors.ink, fontSize: font.body },
  celebration: {
    flex: 1,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  pair: { flexDirection: "row", alignItems: "center" },
  heart: {
    zIndex: 1,
    marginHorizontal: -12,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  heartLabel: { color: colors.heart, fontSize: 24, fontWeight: "800" },
  matchedTitle: { color: colors.white, fontSize: 28, fontWeight: "800", marginTop: space.lg },
  matchedBody: { color: colors.white, fontSize: font.body, lineHeight: 24, textAlign: "center" },
  closeButton: {
    marginTop: space.xl,
    alignSelf: "stretch",
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  closeLabel: { color: colors.brand, fontSize: font.lead, fontWeight: "700" },
  laterButton: { alignSelf: "stretch", height: 48, alignItems: "center", justifyContent: "center" },
  laterLabel: { color: colors.white, fontSize: font.body, fontWeight: "700", opacity: 0.9 },
}));

import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { ApiError } from "@sakini/api-client";
import {
  LIKENESS_RATING_LABELS,
  likesOpen,
  respondNote,
  type ProposalRespondResponse,
  type TalkStatus,
} from "@sakini/shared";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useLater } from "@/lib/use-later";
import {
  brandGradient,
  columnStyle,
  font,
  makeStyles,
  radius,
  SCREEN_MAX_WIDTH,
  space,
  useColors,
} from "@/theme";
import { HeartIcon } from "./icons";
import { Burst, Confetti, Heartbeat, PopIn, RingWave, RiseIn, SlideIn } from "./motion";
import { Avatar } from "./photo";
import { Button, Notice } from "./ui";
import { Text } from "./text";

const RATINGS = [5, 4, 3, 2, 1] as const;
export type Decision = "accepted" | "declined";

/** いいねを押してから、評価を聞く画面を出すまで（ハートが飛び散るのを見せる。Web と同じ） */
export const BURST_MS = 260;
/** いいねを送ったあと、画面を読み直すまでハートを見せる時間（Web と同じ） */
export const LIKED_MS = 1100;
/**
 * いいねを受け付け始める時刻を待つ間、確かめ直す間隔の上限。長いタイマーは Android で止まったり遅れたり
 * しやすく、アプリが裏にある間も進まないので、短く区切って確かめ直す（設計判断 197）
 */
export const LIKES_RECHECK_MS = 60_000;

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/**
 * 画面下の「見送る／いいね」と、送る前の本人らしさの評価（Web の proposals/[id]/respond-actions.tsx と同じ）。
 * 双方が「いいね」したら本マッチング成立の画面を出す。
 * 数晩の会話（設計判断 197）のいいねは、受け付け始める時刻（likesFrom）から。それまでは押せず、時刻を出す
 * （画面を開いたまま時刻を過ぎたら、押せるようにする）。見送りはいつでもできる
 */
export function RespondActions({
  counterpartName,
  counterpartPhotoUrl,
  myName,
  myPhotoUrl,
  talk,
  likesFrom,
  expiresAt,
  onRespond,
  onDone,
  onOpenChat,
}: {
  counterpartName: string;
  counterpartPhotoUrl: string | null;
  myName: string;
  myPhotoUrl: string | null;
  /** AI どうしの数晩の会話の状態（前の流れ・途中・終わり） */
  talk: TalkStatus;
  /** いいねを受け付け始める時刻（前の流れは null で、いつでも） */
  likesFrom: string | null;
  /** 回答の期限（会話の途中は見込み） */
  expiresAt: string;
  onRespond: (decision: Decision, likenessRating: number) => Promise<ProposalRespondResponse>;
  /** 返事を送り終えたとき（画面を読み直す） */
  onDone: () => void;
  /** 本マッチングのやり取りを開く */
  onOpenChat: (matchId: string) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const reduced = useReducedMotion();
  const runLater = useLater();
  const [decision, setDecision] = useState<Decision | null>(null);
  /** いいねを押した回数（押すたびに粒を飛ばし直す）と、送ったあとのハート */
  const [bursts, setBursts] = useState(0);
  const [liked, setLiked] = useState(false);
  // 評価の画面の文言は、開いたときの答えのまま出す（閉じていく間に「見送る」の文言へ変わらないように）
  const [shown, setShown] = useState<Decision>("accepted");
  const [rating, setRating] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 本マッチングが成立したら、その id（お祝いの画面を出す） */
  const [matchedId, setMatchedId] = useState<string | null>(null);
  // いいねを受け付けているか（受け付け始める時刻を過ぎたら、押せるようにする）
  const [now, setNow] = useState(() => new Date());
  const canLike = likesOpen(likesFrom, now);
  const note = respondNote({ talk, likesFrom, expiresAt }, now);

  useEffect(() => {
    if (canLike || !likesFrom) return;
    const wait = new Date(likesFrom).getTime() - Date.now();
    const timer = setTimeout(
      () => setNow(new Date()),
      Math.min(Math.max(0, wait) + 1000, LIKES_RECHECK_MS),
    );
    return () => clearTimeout(timer);
  }, [canLike, likesFrom, now]);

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
      if (result.matchId) {
        setMatchedId(result.matchId);
      } else if (decision === "accepted" && !reduced) {
        // ハートが弾んでから、画面を読み直す（返事を待つ画面に変わる）
        setLiked(true);
        runLater(() => {
          setLiked(false);
          onDone();
        }, LIKED_MS);
      } else {
        onDone();
      }
    } catch (e) {
      setError(messageOf(e, "送れませんでした。もう一度お試しください。"));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <View style={styles.bar}>
        <View style={styles.barColumn}>
          <View style={styles.barButtons}>
            <Pressable
              accessibilityRole="button"
              onPress={() => open("declined")}
              style={({ pressed }) => [styles.pass, pressed && styles.pressed]}
            >
              <Text style={styles.passLabel}>見送る</Text>
            </Pressable>
            <View style={styles.likeBox}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="いいね"
                accessibilityHint={note}
                accessibilityState={{ disabled: !canLike }}
                disabled={!canLike}
                onPress={() => {
                  setBursts((n) => n + 1);
                  // 粒が飛び散るのを見せてから、評価を聞く画面を出す
                  if (reduced) open("accepted");
                  else runLater(() => open("accepted"), BURST_MS);
                }}
                style={({ pressed }) => [
                  styles.like,
                  !canLike && styles.likeDisabled,
                  pressed && styles.pressed,
                ]}
              >
                {/* 主のボタンと同じ、ティールから水色へのグラデーション */}
                <LinearGradient
                  pointerEvents="none"
                  colors={brandGradient(colors)}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                {canLike ? (
                  <Heartbeat>
                    <HeartIcon color={colors.white} size={20} filled />
                  </Heartbeat>
                ) : (
                  <HeartIcon color={colors.white} size={20} filled />
                )}
                <Text style={styles.likeLabel}>いいね</Text>
              </Pressable>
              {/* 押すたびに、ハートと光の粒がボタンのまわりへ飛び散る（設計判断 117） */}
              {bursts > 0 ? <Burst key={bursts} /> : null}
            </View>
          </View>
          <Text style={styles.expires}>{note}</Text>
        </View>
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

      {/* いいねを送ったら、ハートが弾んで光の輪が広がる（本マッチングでないとき） */}
      <Modal visible={liked} transparent animationType="fade" onRequestClose={() => undefined}>
        <View style={styles.likedOverlay}>
          <PopIn>
            <View style={styles.likedHeart} accessible accessibilityLabel="いいねを送りました">
              <RingWave color={colors.heart} />
              <RingWave color={colors.heart} delay={500} />
              <Heartbeat>
                <HeartIcon color={colors.white} size={44} filled />
              </Heartbeat>
            </View>
          </PopIn>
        </View>
      </Modal>

      <Modal visible={matchedId !== null} animationType="fade" onRequestClose={later}>
        {/* 本マッチングのお祝い：ティールから紫へのグラデーションに紙吹雪が舞い、2人の写真が左右から寄って、
            真ん中でハートが弾む（Web と同じ。設計判断 117） */}
        <LinearGradient
          colors={[colors.brand, colors.brand2, colors.celebrationEnd]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.6, y: 1 }}
          style={styles.celebration}
        >
          <Confetti />
          <View style={styles.pair}>
            <SlideIn from="left">
              <Avatar name={myName} url={myPhotoUrl} size={104} ring />
            </SlideIn>
            <PopIn delay={520}>
              <View style={styles.heart}>
                <RingWave color={colors.white} />
                <RingWave color={colors.white} delay={900} />
                <Heartbeat>
                  <HeartIcon color={colors.heart} size={28} filled />
                </Heartbeat>
              </View>
            </PopIn>
            <SlideIn from="right">
              <Avatar name={counterpartName} url={counterpartPhotoUrl} size={104} ring />
            </SlideIn>
          </View>
          <RiseIn delay={700}>
            <Text style={styles.matchedTitle} accessibilityRole="header">
              本マッチングしました！
            </Text>
          </RiseIn>
          <RiseIn delay={820} style={styles.matchedText}>
            <Text style={styles.matchedBody}>
              {counterpartName}さんも、あなたに「いいね」しました。
            </Text>
            <Text style={styles.matchedBody}>さっそくメッセージを送ってみましょう。</Text>
          </RiseIn>
          <RiseIn delay={940} style={styles.matchedButtons}>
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
          </RiseIn>
        </LinearGradient>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  bar: {
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  // 大きい画面では、ボタンをスマホの幅で中央に置く（バーの地は画面いっぱい。設計判断 187）
  barColumn: { ...columnStyle, paddingHorizontal: space.lg, gap: space.xs },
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
  likeBox: { flex: 1.6 },
  like: {
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
    flexDirection: "row",
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  likeLabel: { color: colors.white, fontSize: font.lead, fontWeight: "700" },
  // 受け付け始める前（Web の disabled:opacity-45 と同じ）
  likeDisabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  expires: { color: colors.muted, fontSize: 11, textAlign: "center" },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(44,49,53,0.4)" },
  sheet: {
    ...columnStyle,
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
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  pair: { flexDirection: "row", alignItems: "center" },
  heart: {
    zIndex: 1,
    marginHorizontal: -12,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  matchedTitle: {
    color: colors.white,
    fontSize: 28,
    fontWeight: "800",
    marginTop: space.lg,
    textShadowColor: "rgba(0, 0, 0, 0.25)",
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 24,
  },
  matchedBody: { color: colors.white, fontSize: font.body, lineHeight: 24, textAlign: "center" },
  matchedText: { alignItems: "center", maxWidth: SCREEN_MAX_WIDTH },
  matchedButtons: {
    ...columnStyle,
    maxWidth: SCREEN_MAX_WIDTH - space.xl * 2,
    gap: space.md,
    marginTop: space.xl,
  },
  closeButton: {
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  closeLabel: { color: colors.brand, fontSize: font.lead, fontWeight: "700" },
  laterButton: { height: 48, alignItems: "center", justifyContent: "center" },
  // いいねを送ったあとのハート（画面を少し暗くして、真ん中で弾む）
  likedOverlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10, 15, 17, 0.2)",
  },
  likedHeart: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: colors.heart,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.heart,
    shadowOpacity: 0.6,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 16 },
    elevation: 12,
  },
  laterLabel: { color: colors.white, fontSize: font.body, fontWeight: "700", opacity: 0.9 },
}));

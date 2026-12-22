import { useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  CHAT_TEXT,
  MESSAGE_MAX_LENGTH,
  applyChatIdea,
  chatRows,
  chatTopicSuggestion,
  firstMessageIdeas,
  messageCautionNote,
  type ChatMessage,
  type MembershipPlanMonths,
  type OutgoingMessage,
} from "@sakini/shared";
import { chatDateKey, formatChatDate, formatTime } from "@/lib/format";
import type { ChatData } from "@/lib/messages";
import { fontFamily } from "@/fonts";
import { font, makeStyles, radius, space, useColors, useSideInset } from "@/theme";
import { AfterMatchFeedback } from "./after-match-feedback";
import { EndMatchAction } from "./end-match";
import { MembershipConfirm } from "./membership-confirm";
import { Avatar } from "./photo";
import { SafetyActions, type ReportInput } from "./safety-actions";
import { Button, Notice } from "./ui";
import { Text } from "./text";

type Props = {
  data: ChatData;
  me: string;
  messages: ChatMessage[];
  /** 送っている途中と、送れなかったもの（設計判断 253） */
  pending: OutgoingMessage[];
  /** 前のメッセージがありそうか */
  hasOlder: boolean;
  onBack: () => void;
  /** お相手のプロフィール（提案の画面）を開く。自分宛ての提案がなければ null */
  onOpenProfile: (() => void) | null;
  /** 送る。すぐ pending に入り、結果は待たない */
  onSend: (body: string) => void;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  /** 前のメッセージを読んで足す。読めなかったら false */
  onLoadOlder: () => Promise<boolean>;
  onReport: (input: ReportInput) => Promise<void>;
  onBlock: () => Promise<void>;
  /** 本マッチングを終える（設計判断 81）。終えたら呼ぶ側が読み直す */
  onEndMatch: () => Promise<void>;
  /** 本マッチングのあとの一言を送る（答えないときは rating が null。設計判断 94） */
  onSendFeedback: (rating: number | null, body: string) => Promise<void>;
  /**
   * 鍵の画面の申し込み（Google Play の定期購入。設計判断 106）。申し込めないとき（Android でない・準備中・
   * Google Play につながらないなど）は null で、申し込みを出さない
   */
  membership?: MembershipOffer | null;
};

export type MembershipOffer = {
  /** 出せるプラン（月額と3・6・12か月。料金は Google Play が出す表示。設計判断 131） */
  plans: { months: MembershipPlanMonths; price: string }[];
  /** 選んでいるプラン */
  selectedMonths: MembershipPlanMonths;
  onSelect: (months: MembershipPlanMonths) => void;
  busy: boolean;
  message: string | null;
  onBuy: () => void;
};

/** 一番下からこの高さまでは、一番下を見ているとみなす */
const BOTTOM_MARGIN = 160;

/** 申し込みのボタンの文（月額があれば月額の料金、なければ最初のプランの料金） */
function membershipButtonLabel(plans: MembershipOffer["plans"]): string {
  const monthly = plans.find((plan) => plan.months === 1);
  if (monthly) return `有料会員になる（月額 ${monthly.price}）`;
  const first = plans[0];
  return first ? `有料会員になる（${first.months}か月 ${first.price}）` : "有料会員になる";
}

/** 申し込みのボタンの下の文（自動更新と解約。長いプランがあれば、選べることも） */
function membershipButtonNote(plans: MembershipOffer["plans"]): string {
  const long = plans.filter((plan) => plan.months !== 1).map((plan) => plan.months);
  return (
    "Google Play の定期購入です。選んだプランの期間ごとに自動で更新され、Google Play ストアの「定期購入」からいつでも解約できます。" +
    (long.length > 0 ? `${long.join("・")}か月のプランも選べます。` : "")
  );
}

/**
 * 本マッチング後のやり取り（Web の /messages/[matchId] と同じ中身）。データを受け取って描くだけ。
 * 読む・送る権利がない人（正式公開で、女性以外の有料会員でない人）には鍵の画面だけを出す。
 * 申し込みは Google Play の定期購入だけを出す（設計判断 106）。Web の料金や申し込みへの案内は出さない
 * （ストアの決まり。オーナーの判断。設計判断 71）。
 */
export function ChatView({
  data,
  me,
  messages,
  pending,
  hasOlder,
  onBack,
  onOpenProfile,
  onSend,
  onRetry,
  onDiscard,
  onLoadOlder,
  onReport,
  onBlock,
  onEndMatch,
  onSendFeedback,
  membership = null,
}: Props) {
  const colors = useColors();
  const styles = useStyles();
  // 大きい画面では、上のバー・やり取り・入力欄の中身を、スマホの幅で中央に置く（地と線は画面いっぱい。設計判断 187）
  const inset = useSideInset();
  const sides = (base: number) => (inset > 0 ? { paddingHorizontal: base + inset } : null);
  const [draft, setDraft] = useState("");
  const [older, setOlder] = useState<"idle" | "loading" | "failed">("idle");
  // 前のほうを読んでいる間に、お相手から届いた（下に知らせを出す）
  const [arrived, setArrived] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // 有料会員の申し込みは、最終確認（設計判断 110）で内容を見せてから Google Play の購入へ移る
  const [confirmingMembership, setConfirmingMembership] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const { name } = data;

  const rows = useMemo(() => chatRows(messages, pending, me), [messages, pending, me]);
  const firstId = messages[0]?.id;
  const last = messages.at(-1);
  // スクロールの位置・中身の高さと、そのとき並んでいた最初と最後の1通
  const scroll = useRef({
    top: 0,
    height: 0,
    atBottom: true,
    firstId: undefined as string | undefined,
    lastId: undefined as string | undefined,
  });

  function onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    scroll.current.top = contentOffset.y;
    scroll.current.atBottom =
      contentSize.height - layoutMeasurement.height - contentOffset.y < BOTTOM_MARGIN;
    if (scroll.current.atBottom) setArrived(false);
  }

  /** 中身の高さが変わったら、読んでいる所に合わせてスクロールを動かす */
  function onContentSizeChange(_width: number, height: number) {
    const before = scroll.current;
    const grew = height - before.height;
    const prepended = before.firstId !== undefined && before.firstId !== firstId;
    const appended = before.lastId !== last?.id;
    scroll.current = { ...before, height, firstId, lastId: last?.id };
    if (prepended && !appended) {
      // 前のメッセージを上に足した：読んでいた所を動かさない
      scrollRef.current?.scrollTo({ y: before.top + grew, animated: false });
    } else if (before.atBottom) {
      scrollRef.current?.scrollToEnd({ animated: false });
    } else if (appended && last?.sender_id !== me) {
      setArrived(true);
    }
  }

  async function loadOlder() {
    setOlder("loading");
    setOlder((await onLoadOlder()) ? "idle" : "failed");
  }

  function send() {
    const body = draft.trim();
    if (!body) return;
    // 前のほうを読んでいても、送ったら一番下へ
    scroll.current.atBottom = true;
    onSend(body);
    setDraft("");
  }

  const suggestion =
    data.closed || data.locked || pending.length > 0
      ? null
      : chatTopicSuggestion(messages, me, data.openedAt);

  function pickIdea(idea: string, ideas: string[]) {
    setDraft((current) => applyChatIdea(current, idea, ideas));
    inputRef.current?.focus();
  }

  return (
    <View style={styles.root}>
      <View style={[styles.header, sides(space.sm)]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="メッセージ一覧へ戻る"
          onPress={onBack}
          hitSlop={space.sm}
          style={styles.iconButton}
        >
          <Text style={styles.icon}>‹</Text>
        </Pressable>
        <Pressable
          accessibilityRole={onOpenProfile ? "button" : undefined}
          accessibilityLabel={onOpenProfile ? `${name}さんのプロフィール` : undefined}
          disabled={!onOpenProfile}
          onPress={onOpenProfile ?? undefined}
          style={styles.headerName}
        >
          <Avatar name={name} url={data.photoUrl} size={36} />
          <Text style={styles.name} numberOfLines={1} accessibilityRole="header">
            {name}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="メニュー"
          accessibilityState={{ expanded: menuOpen }}
          onPress={() => setMenuOpen((open) => !open)}
          hitSlop={space.sm}
          style={styles.iconButton}
        >
          <Text style={styles.icon}>⋯</Text>
        </Pressable>
      </View>

      {menuOpen ? (
        <View style={[styles.menu, sides(space.lg)]}>
          {onOpenProfile ? (
            <Pressable accessibilityRole="link" onPress={onOpenProfile}>
              <Text style={styles.menuLink}>プロフィールとAIどうしの会話を見る</Text>
            </Pressable>
          ) : null}
          <EndMatchAction counterpartName={name} closed={data.closed} onEnd={onEndMatch} />
          <SafetyActions
            counterpartName={name}
            canBlock={!data.closed}
            onReport={onReport}
            onBlock={onBlock}
          />
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        testID="chat-scroll"
        style={styles.body}
        contentContainerStyle={[styles.bodyContent, sides(space.lg)]}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={100}
        onContentSizeChange={onContentSizeChange}
      >
        {data.askFeedback ? <AfterMatchFeedback onSend={onSendFeedback} /> : null}
        {data.locked ? (
          <View style={styles.intro}>
            <MatchedMark name={name} url={data.photoUrl} />
            <Text style={styles.introTitle}>{name}さんと本マッチングしました！</Text>
            {data.lockedUnread > 0 ? (
              <Text style={styles.lockedUnread}>
                {name}さんからメッセージが{data.lockedUnread}件届いています
              </Text>
            ) : null}
            <Text style={styles.body14}>
              メッセージを読む・送るには、有料会員への登録が必要です。
            </Text>
            {membership ? (
              <View style={styles.membership}>
                {confirmingMembership ? (
                  <MembershipConfirm
                    plans={membership.plans}
                    selectedMonths={membership.selectedMonths}
                    onSelect={membership.onSelect}
                    busy={membership.busy}
                    onConfirm={membership.onBuy}
                    onCancel={() => setConfirmingMembership(false)}
                  />
                ) : (
                  <>
                    <Button onPress={() => setConfirmingMembership(true)}>
                      {membershipButtonLabel(membership.plans)}
                    </Button>
                    <Text style={styles.muted}>{membershipButtonNote(membership.plans)}</Text>
                  </>
                )}
                {membership.message ? <Notice tone="warn">{membership.message}</Notice> : null}
              </View>
            ) : null}
          </View>
        ) : rows.length === 0 ? (
          <View style={styles.intro}>
            <MatchedMark name={name} url={data.photoUrl} />
            <Text style={styles.introTitle}>{name}さんと本マッチングしました！</Text>
            <Text style={styles.muted}>ここからは、本人どうしのメッセージです。</Text>
            {data.topics.length > 0 ? (
              <View style={styles.topics}>
                <Text style={styles.topicsTitle}>✦ AIどうしの会話から</Text>
                {data.topics.slice(0, 2).map((topic) => (
                  <Text key={topic} style={styles.body14}>
                    ・{topic}
                  </Text>
                ))}
              </View>
            ) : null}
            {!data.closed ? (
              <View style={styles.ideas}>
                <Text style={styles.ideasTitle}>
                  最初のメッセージの例（タップで入力欄に入ります）
                </Text>
                {firstMessageIdeas(data.myName, name).map((idea, _, ideas) => (
                  <Pressable
                    key={idea}
                    accessibilityRole="button"
                    onPress={() => pickIdea(idea, ideas)}
                    style={({ pressed }) => [styles.idea, pressed && styles.pressed]}
                  >
                    <Text style={styles.body14}>{idea}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : (
          <>
            {hasOlder ? (
              <View style={styles.older}>
                {older === "failed" ? <Notice tone="danger">{CHAT_TEXT.olderFailed}</Notice> : null}
                <Button
                  variant="secondary"
                  disabled={older === "loading"}
                  onPress={() => void loadOlder()}
                >
                  {older === "loading" ? CHAT_TEXT.olderLoading : CHAT_TEXT.older}
                </Button>
              </View>
            ) : null}
            <View accessibilityLabel="これまでのメッセージ">
              {rows.map((m, i) => {
                const mine = m.sender_id === me;
                const prev = rows[i - 1];
                const newDay = !prev || chatDateKey(prev.created_at) !== chatDateKey(m.created_at);
                const firstOfGroup = newDay || !prev || prev.sender_id !== m.sender_id;
                const hidden = m.hidden_at !== null;
                const note = messageCautionNote(m, me);
                const failed = m.outgoing?.error ?? null;
                return (
                  <View key={m.id}>
                    {newDay ? <Text style={styles.day}>{formatChatDate(m.created_at)}</Text> : null}
                    <View style={[styles.line, mine ? styles.lineMine : styles.lineTheirs]}>
                      {!mine ? (
                        firstOfGroup ? (
                          <Avatar name={name} url={data.photoUrl} size={32} />
                        ) : (
                          <View style={styles.avatarSpace} />
                        )
                      ) : null}
                      {mine && !failed ? (
                        <Text style={styles.time}>
                          {m.outgoing ? CHAT_TEXT.sending : formatTime(m.created_at)}
                        </Text>
                      ) : null}
                      <Text
                        accessibilityLabel={`${mine ? "あなた" : `${name}さん`}：${m.body}`}
                        style={[
                          styles.bubble,
                          hidden
                            ? styles.bubbleHidden
                            : mine
                              ? styles.bubbleMine
                              : styles.bubbleTheirs,
                          m.outgoing ? styles.bubbleOutgoing : null,
                        ]}
                      >
                        {m.body}
                      </Text>
                      {!mine ? <Text style={styles.time}>{formatTime(m.created_at)}</Text> : null}
                    </View>
                    {failed ? (
                      <View style={styles.failed} accessibilityRole="alert">
                        <Text style={styles.failedText}>{failed}</Text>
                        <View style={styles.failedActions}>
                          {!data.closed ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => onRetry(m.id)}
                              hitSlop={space.sm}
                            >
                              <Text style={styles.failedAction}>{CHAT_TEXT.retry}</Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => onDiscard(m.id)}
                            hitSlop={space.sm}
                          >
                            <Text style={styles.failedAction}>{CHAT_TEXT.discard}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                    {note ? (
                      // 詐欺・勧誘のおそれ（Web と同じ文言。設計判断 79）
                      <Text style={styles.caution} accessibilityRole="alert">
                        {note}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
            {suggestion ? (
              <View style={styles.suggestion}>
                <Text style={styles.topicsTitle}>✦ {suggestion.title}</Text>
                {suggestion.ideas.map((idea) => (
                  <Pressable
                    key={idea}
                    accessibilityRole="button"
                    onPress={() => pickIdea(idea, suggestion.ideas)}
                    style={({ pressed }) => [styles.idea, pressed && styles.pressed]}
                  >
                    <Text style={styles.body14}>{idea}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {data.closed ? (
        <View style={[styles.footer, sides(space.md)]}>
          <Notice title="この本マッチングは終了しました">メッセージは送れません。</Notice>
        </View>
      ) : data.locked ? null : (
        <View style={[styles.footer, styles.composer, sides(space.md)]}>
          {arrived ? (
            <View style={styles.arrivedRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => scrollRef.current?.scrollToEnd({ animated: true })}
                style={styles.arrived}
              >
                <Text style={styles.arrivedLabel}>{CHAT_TEXT.newer} ↓</Text>
              </Pressable>
            </View>
          ) : null}
          <TextInput
            ref={inputRef}
            accessibilityLabel="メッセージを入力"
            placeholder="メッセージを入力"
            placeholderTextColor={colors.muted}
            value={draft}
            onChangeText={setDraft}
            maxLength={MESSAGE_MAX_LENGTH}
            multiline
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="送信"
            accessibilityState={{ disabled: !draft.trim() }}
            disabled={!draft.trim()}
            onPress={send}
            style={({ pressed }) => [styles.send, (!draft.trim() || pressed) && styles.sendDimmed]}
          >
            <Text style={styles.sendLabel}>送信</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** 本マッチングのしるし（お相手の顔写真とハート） */
function MatchedMark({ name, url }: { name: string; url: string | null }) {
  const styles = useStyles();
  return (
    <View style={styles.mark}>
      <Avatar name={name} url={url} size={72} />
      <View style={styles.heart}>
        <Text style={styles.heartLabel}>♥</Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.canvas },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
  },
  iconButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  icon: { color: colors.ink, fontSize: 26, fontWeight: "700" },
  headerName: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm },
  name: { flexShrink: 1, color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  menu: {
    gap: space.md,
    padding: space.lg,
    backgroundColor: colors.surface,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  menuLink: { color: colors.brandText, fontSize: font.body, fontWeight: "700" },
  body: { flex: 1 },
  bodyContent: { padding: space.lg, gap: space.sm },
  intro: {
    alignItems: "center",
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.brandSoft,
  },
  mark: { flexDirection: "row", alignItems: "flex-end" },
  heart: {
    marginLeft: -10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  heartLabel: { color: colors.heart, fontSize: 18, fontWeight: "800" },
  introTitle: { color: colors.ink, fontSize: 18, fontWeight: "800", textAlign: "center" },
  membership: {
    alignSelf: "stretch",
    gap: space.sm,
    marginTop: space.md,
  },
  lockedUnread: {
    alignSelf: "stretch",
    textAlign: "center",
    color: colors.brandStrong,
    fontWeight: "700",
    fontSize: font.body,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    overflow: "hidden",
  },
  body14: { color: colors.ink, fontSize: font.small, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: font.small },
  topics: {
    alignSelf: "stretch",
    gap: 2,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: space.md,
  },
  topicsTitle: { color: colors.brandStrong, fontSize: 12, fontWeight: "700" },
  ideas: { alignSelf: "stretch", gap: space.sm },
  ideasTitle: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  idea: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  pressed: { opacity: 0.7 },
  day: {
    alignSelf: "center",
    marginVertical: space.md,
    color: colors.muted,
    fontSize: 12,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    overflow: "hidden",
  },
  line: { flexDirection: "row", alignItems: "flex-end", gap: space.sm, marginVertical: 2 },
  lineMine: { justifyContent: "flex-end" },
  lineTheirs: { justifyContent: "flex-start" },
  avatarSpace: { width: 32 },
  time: { color: colors.muted, fontSize: 11, paddingBottom: 2 },
  bubble: {
    maxWidth: "72%",
    fontSize: font.small,
    lineHeight: 21,
    borderRadius: 20,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    overflow: "hidden",
  },
  bubbleMine: { color: colors.white, backgroundColor: colors.brand },
  caution: {
    marginLeft: 40,
    marginTop: space.xs,
    maxWidth: "80%",
    color: colors.warn,
    backgroundColor: colors.warnSoft,
    fontSize: 12,
    lineHeight: 18,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    overflow: "hidden",
  },
  // 送っている途中・送れなかったもの（設計判断 253）
  bubbleOutgoing: { opacity: 0.6 },
  failed: { alignItems: "flex-end", gap: space.xs, marginTop: space.xs },
  failedText: { color: colors.danger, fontSize: 12, textAlign: "right" },
  failedActions: { flexDirection: "row", gap: space.lg },
  failedAction: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: "700",
    textDecorationLine: "underline",
    paddingVertical: space.xs,
  },
  older: { alignItems: "center", gap: space.sm },
  suggestion: {
    gap: space.sm,
    marginTop: space.sm,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.brandSoft,
  },
  arrivedRow: { position: "absolute", top: -48, left: 0, right: 0, alignItems: "center" },
  arrived: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
  },
  arrivedLabel: { color: colors.white, fontSize: font.small, fontWeight: "700" },
  bubbleTheirs: { color: colors.ink, backgroundColor: colors.surface },
  // 運営が非表示にしたメッセージ（本文は決まった文言）。ふつうの吹き出しと見分けられるようにする
  bubbleHidden: {
    color: colors.muted,
    fontStyle: "italic",
    borderColor: colors.line,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  footer: {
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    backgroundColor: colors.surface,
    padding: space.md,
  },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 22,
    backgroundColor: colors.canvas,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    fontSize: 16,
    fontFamily: fontFamily.regular,
    color: colors.ink,
  },
  send: {
    height: 44,
    paddingHorizontal: space.lg,
    borderRadius: 22,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  sendDimmed: { opacity: 0.4 },
  sendLabel: { color: colors.white, fontSize: font.body, fontWeight: "700" },
}));

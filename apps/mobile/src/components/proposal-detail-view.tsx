import { useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import {
  AI_CHAT_TEXT,
  COMPATIBILITY_TEXT,
  COUNTERPART_PROFILE_TEXT,
  TALK_TEXT,
  formatJstMoment,
  likesOpen,
  talkNextNote,
  truncateAiReportExcerpt,
  type AiChatResponse,
  type AiReportRequest,
} from "@sakini/shared";
import type { ProposalDetail } from "@/lib/proposals";
import { font, makeStyles, radius, SCREEN_MAX_WIDTH, space } from "@/theme";
import { AgentAvatar } from "./agent-avatar";
import { AiChatTalk, type AiChatActions } from "./ai-chat-talk";
import { AiChatTurnList } from "./ai-chat-turns";
import { AiReportAction } from "./ai-report";
import { ConversationLog } from "./conversation-log";
import { VoiceRequestAction } from "./voice-request";
import { LiveDot } from "./motion";
import { ProfilePhoto } from "./photo";
import { PhotoViewer } from "./photo-viewer";
import { SafetyActions, type ReportInput } from "./safety-actions";
import { Button, Card, Muted, Notice } from "./ui";
import { Text } from "./text";

/**
 * お相手のプロフィール（Web の /proposals/[id] と同じ）。写真・自己紹介・AIどうしの会話を見せる。
 * AIどうしは数日かけて話し、発言は見える時刻から1日目・2日目…と届く。会話が終わったら「AIの感想」
 * （あなたの AI の感想と相性の目安）を出す（設計判断 197）。いいね／見送るは画面の下（RespondActions）。
 * AIとの会話（設計判断 190）：お相手の AI と話す欄と、お相手が自分の AI と話した会話（持ち主が読む）
 */
export function ProposalDetailView({
  data,
  aiChat = null,
  aiChatActions = null,
  onReport,
  onReportAi,
  onVoiceRequest,
  onBlock,
  onOpenChat,
  now = new Date(),
}: {
  data: ProposalDetail;
  /** AIとの会話（API の GET /api/proposals/{id}/ai-chat）。読めなかったときは null（欄を出さない） */
  aiChat?: AiChatResponse | null;
  /** AIとの会話の操作（話す欄から質問を送るなど）。渡さなければ話す欄を出さない */
  aiChatActions?: AiChatActions | null;
  onReport: (input: ReportInput) => Promise<void>;
  /** AI が作った内容（自己紹介・AIどうしの会話・AIとの会話の返事）の報告 */
  onReportAi: (request: AiReportRequest) => Promise<void>;
  /** 「私らしくない」の希望を残す（設計判断 251）。残せなければ例外を投げる */
  onVoiceRequest: (turn: number, request: string) => Promise<void>;
  onBlock: () => Promise<void>;
  /** 本マッチングのやり取りを開く */
  onOpenChat: (matchId: string) => void;
  /** いまの時刻（いいねを受け付けているかの案内に使う。テストで決めるため） */
  now?: Date;
}) {
  const styles = useStyles();
  const { name } = data;
  // AI どうしが話している途中か（返事をしたあとも、会話は続く。設計判断 197）
  const talking =
    data.talk === "talking" && (data.view === "awaiting_you" || data.view === "awaiting_partner");
  // AIの感想（あなたの AI の判定の理由と、相性の目安）は会話が終わってから（読み込みで外している）
  const impression = data.reasons.length > 0 || data.compatibility !== null;
  // 運営が止めているときは話す欄を出さない。話せなくなっても、話した会話は読める
  const talk = aiChat?.talk;
  const showTalk = talk !== undefined && talk.enabled && (talk.available || talk.turns.length > 0);
  const received = aiChat?.received ?? [];
  return (
    <View style={styles.stack}>
      {/* 住まいが返らないお相手（見えなくなった人）には、写真がないとは書かない（設計判断 236） */}
      <Photos name={name} urls={data.photoUrls} note={data.area !== null} />

      <View style={styles.headline}>
        {/* 相性の目安は、下の「AIの感想」に、意味の説明と一緒に出す */}
        <Text style={styles.badge}>✦ AIマッチング</Text>
        <Text style={styles.name} accessibilityRole="header">
          {name}
          {data.age !== null ? <Text style={styles.age}>　{data.age}歳</Text> : null}
        </Text>
        {data.area ? <Text style={styles.area}>{data.area}</Text> : null}
        {data.interests.length > 0 ? (
          <View style={styles.chips} accessibilityLabel="趣味">
            {data.interests.map((i) => (
              <Text
                key={i.value}
                style={[styles.chip, i.common ? styles.chipCommon : styles.chipSoft]}
                accessibilityLabel={i.common ? `${i.label}（共通）` : i.label}
              >
                {i.common ? `✓ ${i.label}` : i.label}
              </Text>
            ))}
          </View>
        ) : null}
        {/* さがすの一覧と同じ項目（設計判断 243） */}
        {data.priorities.length > 0 ? (
          <Fact label={COUNTERPART_PROFILE_TEXT.priorities} value={data.priorities.join("・")} />
        ) : null}
        {data.marriageIntent ? (
          <Fact label={COUNTERPART_PROFILE_TEXT.marriage} value={data.marriageIntent} />
        ) : null}
      </View>

      {talking ? (
        <View style={styles.talking}>
          <View style={styles.talkingTitleRow}>
            <LiveDot />
            <Text style={styles.talkingTitle}>
              {TALK_TEXT.progress(data.talkDay, data.talkDays)}
            </Text>
          </View>
          <Text style={styles.body}>
            {TALK_TEXT.schedule}
            {data.view === "awaiting_you"
              ? likesOpen(data.likesFrom, now) || !data.likesFrom
                ? TALK_TEXT.likesOpenDuringTalk
                : `${TALK_TEXT.likesFrom(data.likesFrom)}${TALK_TEXT.declineAnytime}`
              : null}
            {TALK_TEXT.impressionLater}
          </Text>
        </View>
      ) : null}
      {data.talk === "ended" && data.view === "awaiting_you" ? (
        <Notice title={TALK_TEXT.ended}>
          {impression
            ? "会話の全体と「AIの感想」を読んで、本マッチングするか決めましょう。"
            : "会話の全体を読んで、本マッチングするか決めましょう。"}
        </Notice>
      ) : null}

      <StatusNotice data={data} onOpenChat={onOpenChat} />

      {/* AIの感想：会話が終わってから、あなたの AI の感想と相性の目安を出す（設計判断 197）。
          会話のあとの判定で AIマッチングを止めないので、合わないところを挙げることもある（印は付けない） */}
      {impression ? (
        <Card>
          <View style={styles.impressionHeader}>
            {/* あなたのAIのアバター（Web と同じ。設計判断 201）。まだ作っていなければ、今までの光の印 */}
            {data.myAvatar ? (
              <View style={styles.impressionTitle}>
                <AgentAvatar seed={data.myAvatar.seed} style={data.myAvatar.style} size={30} />
                <Text style={styles.cardTitleBrand} accessibilityRole="header">
                  {TALK_TEXT.impressionTitle}
                </Text>
              </View>
            ) : (
              <Text style={styles.cardTitleBrand} accessibilityRole="header">
                ✦ {TALK_TEXT.impressionTitle}
              </Text>
            )}
            {data.compatibility !== null ? (
              <Text style={styles.compatibility}>
                {COMPATIBILITY_TEXT.label(data.compatibility)}
              </Text>
            ) : null}
          </View>
          <Muted>
            {TALK_TEXT.impressionLead}
            {data.compatibility !== null ? `相性の％は、${COMPATIBILITY_TEXT.note}` : null}
          </Muted>
          {data.reasons.map((reason) => (
            <View key={reason} style={styles.reason}>
              <View style={styles.reasonDot} />
              <Text style={[styles.body, styles.flex]}>{reason}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      {data.personaText ? (
        <Card>
          <Text style={styles.cardTitle}>自己紹介</Text>
          <Text style={styles.body}>{data.personaText}</Text>
          <Muted>質問票の回答をもとに、AIがまとめました。</Muted>
          <AiReportAction
            target={{
              source: "profile",
              sessionId: data.sessionId,
              excerpt: truncateAiReportExcerpt(data.personaText),
            }}
            onSubmit={onReportAi}
          />
        </Card>
      ) : null}

      <Card>
        <Text style={styles.cardTitle}>AIどうしの会話</Text>
        {/* 数晩の会話は日ごとに区切り、畳まない（新しい日の発言を読みに来るため）。前の流れは今のまま畳む */}
        <ConversationLog
          messages={data.messages}
          mySide={data.mySide}
          labels={data.labels}
          collapseAfter={data.talk === "legacy" ? 4 : undefined}
          byDay={data.talk !== "legacy"}
          more={data.talk === "talking" ? talkNextNote(data.talkNextAt, now) : undefined}
          myAvatar={
            data.myAvatar ? (
              <AgentAvatar seed={data.myAvatar.seed} style={data.myAvatar.style} size={22} />
            ) : undefined
          }
          myAction={(m) => (
            <VoiceRequestAction
              content={m.content}
              saved={data.voicedTurns.includes(m.turn)}
              onSubmit={(request) => onVoiceRequest(m.turn, request)}
            />
          )}
        />
        <AiReportAction
          target={{ source: "conversation", sessionId: data.sessionId }}
          onSubmit={onReportAi}
        />
      </Card>

      {showTalk && aiChatActions ? (
        // いいね・見送るを返したら（表示が変わったら）、話せるかを読み直した値から作り直す
        <AiChatTalk
          key={data.view}
          counterpartName={name}
          initial={talk}
          actions={aiChatActions}
          onReport={onReportAi}
        />
      ) : null}

      {received.length > 0 ? (
        <Card>
          <Text style={styles.cardTitle} accessibilityRole="header">
            {AI_CHAT_TEXT.receivedTitle(name)}
          </Text>
          <Muted>{AI_CHAT_TEXT.receivedLead(name)}</Muted>
          <AiChatTurnList
            turns={received}
            questionLabel={AI_CHAT_TEXT.counterpart(name)}
            answerLabel={AI_CHAT_TEXT.myAi}
            mine="answer"
            label={AI_CHAT_TEXT.receivedTitle(name)}
            onReport={onReportAi}
          />
          <Muted>{AI_CHAT_TEXT.receivedReport}</Muted>
        </Card>
      ) : null}

      <SafetyActions counterpartName={name} onReport={onReport} onBlock={onBlock} />
    </View>
  );
}

/** 見出しと値の1行（まとめて読み上げる） */
function Fact({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.fact} accessible accessibilityLabel={`${label}：${value}`}>
      <Text style={styles.area}>{label}</Text>
      <Text style={[styles.body, styles.flex]}>{value}</Text>
    </View>
  );
}

/** 写真（2枚以上なら横に送って見る）。押すと、切り抜かずに大きく見られる（設計判断 243） */
function Photos({ name, urls, note }: { name: string; urls: string[]; note: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const viewer = <PhotoViewer name={name} urls={urls} start={open} onClose={() => setOpen(null)} />;
  const first = urls[0];
  if (first === undefined) {
    return (
      <ProfilePhoto name={name} url={null} aspectRatio={4 / 3} note={note} style={styles.photo} />
    );
  }
  if (urls.length === 1) {
    return (
      <>
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={COUNTERPART_PROFILE_TEXT.openPhoto(name, 1)}
          onPress={() => setOpen(0)}
        >
          <ProfilePhoto name={name} url={first} style={styles.photo} />
        </Pressable>
        {viewer}
      </>
    );
  }
  // 大きい画面でも、スマホの幅の画面と同じ大きさにする（画面の中身の幅に上限がある。設計判断 187）
  const itemWidth = Math.round(Math.min(width, SCREEN_MAX_WIDTH) * 0.8);
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={itemWidth + space.sm}
        decelerationRate="fast"
        accessibilityLabel={`${name}さんの写真`}
        contentContainerStyle={styles.photoRow}
      >
        {urls.map((url, i) => (
          <Pressable
            key={url}
            accessibilityRole="imagebutton"
            accessibilityLabel={COUNTERPART_PROFILE_TEXT.openPhoto(name, i + 1)}
            onPress={() => setOpen(i)}
            style={{ width: itemWidth }}
          >
            <ProfilePhoto name={name} url={url} style={styles.photo} />
          </Pressable>
        ))}
      </ScrollView>
      {viewer}
    </>
  );
}

function StatusNotice({
  data,
  onOpenChat,
}: {
  data: ProposalDetail;
  onOpenChat: (matchId: string) => void;
}) {
  const styles = useStyles();
  const { name } = data;
  switch (data.view) {
    case "awaiting_partner":
      return (
        <Notice tone="ok" title="いいねしました！">
          {/* 会話の途中は、期限がまだ見込みなので出さない（設計判断 197） */}
          {data.talk === "talking"
            ? TALK_TEXT.likedDuringTalk(name)
            : `${name}さんの返事を待っています。お互いに「いいね」したら本マッチング。メールとアプリでお知らせします（期限：${formatJstMoment(data.expiresAt)}）。`}
        </Notice>
      );
    case "matched": {
      const { matchId } = data;
      return (
        <View style={styles.matched}>
          <Notice tone="ok" title="本マッチングしました！">
            {name}さんも、あなたに「いいね」しました。
          </Notice>
          {matchId ? <Button onPress={() => onOpenChat(matchId)}>メッセージを送る</Button> : null}
        </View>
      );
    }
    case "not_matched":
      return (
        <Notice title="今回は本マッチングしませんでした">
          あなたのAIが、また新しいお相手と話してみます。
        </Notice>
      );
    case "ended":
      return <Notice title="この本マッチングは終了しました" />;
    case "declined":
      return <Notice title="このお相手は見送りました" />;
    case "expired":
      return <Notice title="回答の期限が過ぎました" />;
    case "awaiting_you":
      return null;
  }
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  photo: { borderRadius: radius.lg },
  photoRow: { gap: space.sm },
  headline: { gap: space.xs },
  // AI どうしが話している途中の帯（Web の詳細の role="status" の帯）
  talking: {
    gap: space.xs,
    borderRadius: radius.lg,
    borderColor: colors.brand,
    borderWidth: 1,
    backgroundColor: colors.brandSoft,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  talkingTitleRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  talkingTitle: { color: colors.ink, fontSize: font.small, fontWeight: "800" },
  impressionHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  impressionTitle: { flexDirection: "row", alignItems: "center", gap: space.sm },
  compatibility: {
    color: colors.surface,
    backgroundColor: colors.brand,
    fontSize: 12,
    fontWeight: "800",
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    overflow: "hidden",
  },
  badge: {
    alignSelf: "flex-start",
    color: colors.brandStrong,
    backgroundColor: colors.brandSoft,
    fontSize: 12,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    overflow: "hidden",
  },
  name: { color: colors.ink, fontSize: font.title, fontWeight: "800", lineHeight: 32 },
  age: { fontSize: 18, fontWeight: "700" },
  area: { color: colors.muted, fontSize: font.small },
  fact: { flexDirection: "row", gap: space.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: space.xs },
  chip: {
    fontSize: 12,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: space.xs,
    overflow: "hidden",
  },
  chipCommon: { color: colors.white, backgroundColor: colors.brand },
  chipSoft: { color: colors.brandStrong, backgroundColor: colors.brandSoft },
  matched: { gap: space.sm },
  cardTitle: { color: colors.ink, fontSize: font.body, fontWeight: "800" },
  cardTitleBrand: { color: colors.brandStrong, fontSize: font.body, fontWeight: "800" },
  reason: { flexDirection: "row", gap: space.sm },
  reasonDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 7,
    backgroundColor: colors.brand,
  },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 21 },
  flex: { flex: 1 },
}));

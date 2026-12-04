import { ScrollView, View, useWindowDimensions } from "react-native";
import {
  AI_CHAT_TEXT,
  COMPATIBILITY_TEXT,
  truncateAiReportExcerpt,
  type AiChatResponse,
  type AiReportRequest,
} from "@sakini/shared";
import { formatDateTime } from "@/lib/format";
import type { ProposalDetail } from "@/lib/proposals";
import { font, makeStyles, radius, SCREEN_MAX_WIDTH, space } from "@/theme";
import { AiChatTalk, type AiChatActions } from "./ai-chat-talk";
import { AiChatTurnList } from "./ai-chat-turns";
import { AiReportAction } from "./ai-report";
import { ConversationLog } from "./conversation-log";
import { ProfilePhoto } from "./photo";
import { SafetyActions, type ReportInput } from "./safety-actions";
import { Button, Card, Muted, Notice } from "./ui";
import { Text } from "./text";

/**
 * お相手のプロフィール（Web の /proposals/[id] と同じ）。写真・自己紹介・AIどうしの会話と、
 * あなたのAIが「相性がよさそう」と思った理由を見せる。いいね／見送るは画面の下（RespondActions）。
 * AIとの会話（設計判断 190）：お相手の AI と話す欄と、お相手が自分の AI と話した会話（持ち主が読む）
 */
export function ProposalDetailView({
  data,
  aiChat = null,
  aiChatActions = null,
  onReport,
  onReportAi,
  onBlock,
  onOpenChat,
}: {
  data: ProposalDetail;
  /** AIとの会話（API の GET /api/proposals/{id}/ai-chat）。読めなかったときは null（欄を出さない） */
  aiChat?: AiChatResponse | null;
  /** AIとの会話の操作（話す欄から質問を送るなど）。渡さなければ話す欄を出さない */
  aiChatActions?: AiChatActions | null;
  onReport: (input: ReportInput) => Promise<void>;
  /** AI が作った内容（自己紹介・AIどうしの会話・AIとの会話の返事）の報告 */
  onReportAi: (request: AiReportRequest) => Promise<void>;
  onBlock: () => Promise<void>;
  /** 本マッチングのやり取りを開く */
  onOpenChat: (matchId: string) => void;
}) {
  const styles = useStyles();
  const { name } = data;
  // 運営が止めているときは話す欄を出さない。話せなくなっても、話した会話は読める
  const talk = aiChat?.talk;
  const showTalk = talk !== undefined && talk.enabled && (talk.available || talk.turns.length > 0);
  const received = aiChat?.received ?? [];
  return (
    <View style={styles.stack}>
      <Photos name={name} urls={data.photoUrls} />

      <View style={styles.headline}>
        <View style={styles.badgeRow}>
          <Text style={styles.badge}>✦ AIマッチング</Text>
          {data.compatibility !== null ? (
            <>
              <Text style={styles.compatibility}>
                {COMPATIBILITY_TEXT.label(data.compatibility)}
              </Text>
              <Text style={styles.compatibilityNote}>{COMPATIBILITY_TEXT.note}</Text>
            </>
          ) : null}
        </View>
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
      </View>

      <StatusNotice data={data} onOpenChat={onOpenChat} />

      {data.reasons.length > 0 ? (
        <Card>
          <Text style={styles.cardTitleBrand}>✦ AIどうしの会話から</Text>
          {data.reasons.map((reason) => (
            <View key={reason} style={styles.reason}>
              <Text style={styles.check}>✓</Text>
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
        <ConversationLog
          messages={data.messages}
          mySide={data.mySide}
          labels={data.labels}
          collapseAfter={4}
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

/** 写真（2枚以上なら横に送って見る） */
function Photos({ name, urls }: { name: string; urls: string[] }) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  if (urls.length <= 1) {
    return (
      <ProfilePhoto
        name={name}
        url={urls[0] ?? null}
        label={urls[0] ? `${name}さんの写真 1` : undefined}
        aspectRatio={urls[0] ? 4 / 5 : 4 / 3}
        style={styles.photo}
      />
    );
  }
  // 大きい画面でも、スマホの幅の画面と同じ大きさにする（画面の中身の幅に上限がある。設計判断 187）
  const itemWidth = Math.round(Math.min(width, SCREEN_MAX_WIDTH) * 0.8);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={itemWidth + space.sm}
      decelerationRate="fast"
      accessibilityLabel={`${name}さんの写真`}
      contentContainerStyle={styles.photoRow}
    >
      {urls.map((url, i) => (
        <ProfilePhoto
          key={url}
          name={name}
          url={url}
          label={`${name}さんの写真 ${i + 1}`}
          style={[styles.photo, { width: itemWidth }]}
        />
      ))}
    </ScrollView>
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
          {name}
          さんの返事を待っています。お互いに「いいね」したら本マッチング。メールとアプリでお知らせします（期限：
          {formatDateTime(data.expiresAt)}）。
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
  badgeRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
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
  compatibilityNote: { color: colors.muted, fontSize: 12 },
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
  check: { color: colors.brandText, fontSize: font.body, fontWeight: "800" },
  body: { color: colors.ink, fontSize: font.small, lineHeight: 21 },
  flex: { flex: 1 },
}));

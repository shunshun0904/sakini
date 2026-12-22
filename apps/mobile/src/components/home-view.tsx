import {
  AI_CHAT_TALKERS_TEXT,
  ALREADY_REGISTERED_TEXT,
  AUTO_MATCHING_TEXT,
  CONVERSATION_COUNT_TEXT,
  HOME_LIKED_TEXT,
  HOME_MATCHING_TEXT,
  NO_CANDIDATES_TEXT,
  PATHS,
  PENDING_LIMIT_TEXT,
  QUESTIONNAIRE_REVIEW_TEXT,
  pendingLimitReached,
  type AppWebPage,
} from "@sakini/shared";
import { Pressable, StyleSheet, View } from "react-native";
import type { HomeData } from "@/lib/home";
import type { RegistrationScreen } from "@/lib/onboarding";
import { font, makeStyles, radius, space } from "@/theme";
import { AgentAvatar } from "./agent-avatar";
import { DailyQuestion, type SaveAnswer } from "./daily-question";
import { AiOrb, PopIn, RiseIn } from "./motion";
import { Button, Card, Muted, Notice, Stat } from "./ui";
import { PhraseText, Text } from "./text";

type Props = {
  data: HomeData;
  /** 規約などを、アプリの中のブラウザ（アプリ用の表示）で開く */
  onOpenPage: (page: AppWebPage) => void;
  onOpenProposals: () => void;
  onOpenMessages: () => void;
  onOpenSettings: () => void;
  /** 登録の手続きの画面を開く */
  onContinue: (screen: RegistrationScreen) => void;
  /** 質問票を、その設問の段から開く（本人らしさの評価が低い人への案内） */
  onReviewQuestionnaire: (step: string) => void;
  /** ご意見を送る画面を開く（β版の声。設計判断 94） */
  onOpenFeedback: () => void;
  /** あなたのAIの画面を開く（見出しの横のアバターから。設計判断 201） */
  onOpenAgent: () => void;
  /** 今日の1問の答えを保存する（設計判断 241） */
  onSaveAnswer: SaveAnswer;
  onSignOut: () => void;
};

/**
 * ホームの中身（データを受け取って描くだけ。読み込みは src/app/index.tsx）。
 * 登録の手続きは、アプリの画面へ進める。アプリでまだ作っていない手続きは、ブラウザで使ってもらうよう案内する。
 * ログイン後の Web はアプリから開かない（有料会員の申し込みへ進めてしまうため。設計判断 70）
 */
export function HomeView({
  data,
  onOpenPage,
  onOpenProposals,
  onOpenMessages,
  onOpenSettings,
  onContinue,
  onReviewQuestionnaire,
  onOpenFeedback,
  onOpenAgent,
  onSaveAnswer,
  onSignOut,
}: Props) {
  const styles = useStyles();
  const { step, summary } = data;
  const prelaunch = data.phase === "prelaunch";
  // 毎晩の自動のAIマッチングを止めているか（設計判断 197。Web のホームと同じ）
  const autoOff = step.kind === "home" && !prelaunch && !data.paused && !data.autoMatching;

  return (
    <View style={styles.stack}>
      <View style={styles.headerRow}>
        <RiseIn style={styles.header}>
          <Text style={styles.greeting}>
            {data.name ? `${data.greeting}、${data.name}さん` : data.greeting}
          </Text>
          {/* 横にアバターが並ぶので、言葉の区切りで改行する（設計判断 186・201） */}
          <PhraseText style={styles.headline} accessibilityRole="header">
            {headline(data)}
          </PhraseText>
        </RiseIn>
        {/* あなたのAIのアバター（本人にだけ見せる。押すと、あなたのAIの画面へ。Web のホームと同じ。設計判断 201） */}
        {data.avatar ? (
          <PopIn delay={160}>
            <Pressable
              onPress={onOpenAgent}
              accessibilityRole="button"
              accessibilityLabel="あなたのAIを見る"
              hitSlop={6}
              style={({ pressed }) => [styles.avatarLink, pressed && styles.avatarPressed]}
            >
              <AgentAvatar seed={data.avatar.seed} style={data.avatar.style} size={60} />
              <Text style={styles.avatarCaption}>あなたのAI</Text>
            </Pressable>
          </PopIn>
        ) : null}
      </View>

      {/* アバターの真下に、吹き出しで話す（Web のホームと同じ。設計判断 241） */}
      {data.waiting?.word ? (
        <RiseIn delay={200} style={styles.word}>
          <View style={styles.wordTail} />
          <PhraseText
            style={styles.wordText}
            accessibilityLabel={`あなたのAIのひとこと：${data.waiting.word}`}
          >
            {data.waiting.word}
          </PhraseText>
        </RiseIn>
      ) : null}

      {step.kind === "continue" ? (
        <Card>
          <Text style={styles.cardTitle}>{step.title}</Text>
          <Text style={styles.body}>{step.description}</Text>
          <Button onPress={() => onContinue(step.screen)}>続ける</Button>
        </Card>
      ) : null}

      {step.kind === "continue_on_web" ? (
        <Card>
          <Text style={styles.cardTitle}>{step.title}</Text>
          <Text style={styles.body}>{step.description}</Text>
          <Muted>
            アプリでの登録の手続きは準備中です。いまはパソコンやスマートフォンのブラウザで Sakini
            を開き、同じメールアドレスでログインして続けてください。
          </Muted>
        </Card>
      ) : null}

      {step.kind === "reviewing" ? (
        <Notice tone="ok" title="年齢確認を審査しています">
          結果はメールでお知らせします。承認されると、あなたのAIがお相手と話し始めます。
        </Notice>
      ) : null}

      {step.kind === "waitlisted" ? (
        <Notice title="待機リストに登録しました">
          お住まいの地域でサービスを始めたら、メールでお知らせします。
        </Notice>
      ) : null}

      {step.kind === "unavailable" ? (
        <>
          <Notice tone="danger" title="現在、このアカウントはご利用いただけません" />
          <Button variant="secondary" onPress={() => onOpenPage(PATHS.contact)}>
            お問い合わせ
          </Button>
        </>
      ) : null}

      {/* 同じメールの受信箱で、すでに登録されている人（設計判断 185。前のアカウントのメールアドレスは出さない） */}
      {step.kind === "alreadyRegistered" ? (
        <>
          <Notice tone="warn" title={ALREADY_REGISTERED_TEXT.title}>
            {ALREADY_REGISTERED_TEXT.body}
          </Notice>
          <Muted>{ALREADY_REGISTERED_TEXT.help}</Muted>
          <Button onPress={onSignOut}>{ALREADY_REGISTERED_TEXT.signOut}</Button>
          <Button variant="secondary" onPress={() => onOpenPage(PATHS.contact)}>
            お問い合わせ
          </Button>
        </>
      ) : null}

      {step.kind === "home" && data.paused ? (
        <Notice tone="warn" title="お相手探しはお休み中です">
          {prelaunch
            ? "再開すると、β版の公開からあなたのAIがお相手と話します。"
            : "再開すると、今夜からあなたのAIがお相手と話します。"}
          設定から再開できます。
        </Notice>
      ) : null}

      {step.kind === "home" && prelaunch ? (
        <Notice title="β版の公開から、あなたのAIがお相手と話し始めます">
          公開したら、お知らせします。
        </Notice>
      ) : null}

      {/* 返事待ちが上限に達して、毎晩の自動のAIマッチングを止めているとき（設計判断 124。Web のホームと同じ）。
          自分で止めているときは、そちらを案内する */}
      {step.kind === "home" &&
      summary &&
      !prelaunch &&
      !data.paused &&
      !autoOff &&
      data.pendingLimit !== null &&
      pendingLimitReached(summary.awaitingYou, data.pendingLimit) ? (
        <Notice title={PENDING_LIMIT_TEXT.title}>
          {PENDING_LIMIT_TEXT.body(data.pendingLimit)}
        </Notice>
      ) : null}

      {/* 毎晩の自動のAIマッチングを止めているとき（設計判断 197。Web のホームと同じ） */}
      {autoOff ? (
        <Notice title={AUTO_MATCHING_TEXT.homeTitle}>
          {AUTO_MATCHING_TEXT.homeBody}設定から、また始められます。
        </Notice>
      ) : null}

      {/* AIマッチングを待つ間は、あなたのAIの光の玉を出す（Web のホームと同じ。設計判断 117） */}
      {step.kind === "home" &&
      summary &&
      !prelaunch &&
      !data.paused &&
      !autoOff &&
      !data.noCandidates &&
      summary.awaitingYou === 0 ? (
        <RiseIn delay={120}>
          <Card>
            <View style={styles.orbCard}>
              <AiOrb />
              <Text style={styles.cardTitle}>{HOME_MATCHING_TEXT.waitingTitle}</Text>
              <Muted>{HOME_MATCHING_TEXT.waitingBody}</Muted>
            </View>
          </Card>
        </RiseIn>
      ) : null}

      {/* 条件に合う方と全員組み終えたとき（設計判断 245。Web のホームと同じ） */}
      {data.noCandidates ? (
        <RiseIn delay={120}>
          <Card>
            <PhraseText style={styles.cardTitle}>
              {NO_CANDIDATES_TEXT.title(data.conversations)}
            </PhraseText>
            <Muted>{NO_CANDIDATES_TEXT.body}</Muted>
            {data.noCandidates.length > 0 ? (
              <Text style={styles.body}>{NO_CANDIDATES_TEXT.widen}</Text>
            ) : null}
            {data.noCandidates.map((action, index) => (
              <Button
                key={action.step}
                variant={index === 0 ? "secondary" : "text"}
                onPress={() => onReviewQuestionnaire(action.step)}
              >
                {action.label}
              </Button>
            ))}
          </Card>
        </RiseIn>
      ) : null}

      {data.waiting ? (
        <DailyQuestion
          // 日が変わって質問が替わったら、選びかけの答えを持ち越さない
          key={data.waiting.question.kind === "ask" ? data.waiting.question.question.id : "done"}
          state={data.waiting.question}
          onSave={onSaveAnswer}
          onOpenAnswers={onOpenAgent}
        />
      ) : null}

      {step.kind === "home" && summary && !prelaunch ? (
        <Card>
          {data.conversations !== null ? (
            <>
              <Stat
                label={CONVERSATION_COUNT_TEXT.label}
                note={CONVERSATION_COUNT_TEXT.note}
                value={CONVERSATION_COUNT_TEXT.value(data.conversations)}
              />
              <View style={styles.divider} />
            </>
          ) : null}
          {/* この1週間で、あなたのAIと話した人の数（前向きな数だけ。設計判断 193）。0人なら出さない */}
          {data.aiChatTalkers !== null && data.aiChatTalkers > 0 ? (
            <>
              <Stat
                label={AI_CHAT_TALKERS_TEXT.label}
                note={AI_CHAT_TALKERS_TEXT.note}
                value={AI_CHAT_TALKERS_TEXT.value(data.aiChatTalkers)}
              />
              <View style={styles.divider} />
            </>
          ) : null}
          <Stat
            label="AIマッチング"
            note="あなたの返事を待っているお相手"
            value={`${summary.awaitingYou}人`}
          />
          {/* いいねしたお相手が、どこへ行ったか分からなくならないように出す（設計判断 244） */}
          {summary.liked > 0 ? (
            <>
              <View style={styles.divider} />
              <Stat
                label={HOME_LIKED_TEXT.label}
                note={HOME_LIKED_TEXT.note}
                value={`${summary.liked}人`}
              />
            </>
          ) : null}
          <View style={styles.divider} />
          <Stat label="本マッチング" note="新しい本マッチング" value={`${summary.newMatches}件`} />
          <View style={styles.divider} />
          <Stat
            label="メッセージ"
            note={summary.unread > 0 ? `未読 ${summary.unread}件` : "やり取りしているお相手"}
            value={`${summary.talks}件`}
          />
        </Card>
      ) : null}

      {step.kind === "home" ? (
        <>
          <Button onPress={onOpenProposals}>お相手を見る</Button>
          <Button variant="secondary" onPress={onOpenMessages}>
            メッセージを見る
          </Button>
        </>
      ) : null}

      {step.kind === "home" && data.suggestReview ? (
        <Card>
          <Text style={styles.cardTitle}>{QUESTIONNAIRE_REVIEW_TEXT.title}</Text>
          <Text style={styles.body}>{QUESTIONNAIRE_REVIEW_TEXT.body}</Text>
          {QUESTIONNAIRE_REVIEW_TEXT.actions.map((action, index) => (
            <Button
              key={action.step}
              variant={index === 0 ? "secondary" : "text"}
              onPress={() => onReviewQuestionnaire(action.step)}
            >
              {action.label}
            </Button>
          ))}
        </Card>
      ) : null}

      {step.kind === "home" ? (
        <Button variant="text" onPress={onOpenFeedback}>
          ご意見を送る
        </Button>
      ) : null}

      {step.kind === "alreadyRegistered" ? null : step.kind === "unavailable" ? (
        // 利用できない人は、Web と同じく設定を開けない（お問い合わせとログアウトだけ）
        <Button variant="text" onPress={onSignOut}>
          ログアウト
        </Button>
      ) : (
        <Button variant="secondary" onPress={onOpenSettings}>
          設定
        </Button>
      )}
    </View>
  );
}

function headline(data: HomeData): string {
  switch (data.step.kind) {
    case "continue":
    case "continue_on_web":
      return "登録の続きをお願いします";
    case "reviewing":
      return "もう少しで始まります";
    case "waitlisted":
      return "サービスの開始をお待ちください";
    case "unavailable":
      return "ご利用いただけません";
    case "alreadyRegistered":
      return ALREADY_REGISTERED_TEXT.title;
    case "home": {
      // Web のホームと同じ見出し（返事を待っているお相手がいれば、話している途中か・終わったか。設計判断 197）
      const prelaunch = data.phase === "prelaunch";
      if (data.noCandidates) return NO_CANDIDATES_TEXT.headline;
      return HOME_MATCHING_TEXT.headline({
        awaitingYou: prelaunch ? 0 : (data.summary?.awaitingYou ?? 0),
        talking: data.summary?.talking ?? false,
        prelaunch,
        autoMatching: prelaunch || data.paused || data.autoMatching,
      });
    }
  }
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  headerRow: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  header: { flex: 1, minWidth: 0, gap: space.xs },
  avatarLink: { alignItems: "center", gap: 2, padding: space.xs, borderRadius: radius.lg },
  avatarPressed: { opacity: 0.7, transform: [{ scale: 0.96 }] },
  avatarCaption: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  word: {
    marginTop: -space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  wordTail: {
    position: "absolute",
    top: -6,
    right: 32,
    width: 12,
    height: 12,
    transform: [{ rotate: "45deg" }],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  wordText: { color: colors.ink, fontSize: font.small, lineHeight: 22 },
  greeting: { color: colors.muted, fontSize: font.small },
  headline: { color: colors.ink, fontSize: font.title, fontWeight: "800", lineHeight: 32 },
  cardTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  orbCard: { alignItems: "center", gap: space.sm, paddingVertical: space.sm },
}));

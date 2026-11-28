import {
  CONVERSATION_COUNT_TEXT,
  OUTSIDE_AREA_TEXT,
  PATHS,
  PENDING_LIMIT_TEXT,
  QUESTIONNAIRE_REVIEW_TEXT,
  betaLaunchAreaNote,
  isInBetaLaunchArea,
  isOutsideServiceArea,
  outsideAreaNote,
  pendingLimitReached,
  type AppWebPage,
} from "@sakini/shared";
import { StyleSheet, View } from "react-native";
import type { HomeData } from "@/lib/home";
import type { RegistrationScreen } from "@/lib/onboarding";
import { font, makeStyles, space } from "@/theme";
import { AiOrb, RiseIn } from "./motion";
import { Button, Card, Muted, Notice, Stat } from "./ui";
import { Text } from "./text";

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
  onSignOut,
}: Props) {
  const styles = useStyles();
  const { step, summary } = data;
  const prelaunch = data.phase === "prelaunch";
  // β版は首都圏から（設計判断 142）。居住地がまだなら、首都圏として案内する
  const inLaunchArea = !data.prefecture || isInBetaLaunchArea(data.prefecture);
  // 提供エリアの外の人は、その地域で始めるまで AIマッチングの対象にならない（設計判断 144）
  const outsideArea = !prelaunch && isOutsideServiceArea(data.prefecture, data.serviceArea);

  return (
    <View style={styles.stack}>
      <RiseIn style={styles.header}>
        <Text style={styles.greeting}>
          {data.name ? `${data.greeting}、${data.name}さん` : data.greeting}
        </Text>
        <Text style={styles.headline} accessibilityRole="header">
          {headline(data)}
        </Text>
      </RiseIn>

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

      {step.kind === "home" && data.paused ? (
        <Notice tone="warn" title="お相手探しはお休み中です">
          {prelaunch
            ? "再開すると、β版の公開からあなたのAIがお相手と話します。"
            : outsideArea
              ? OUTSIDE_AREA_TEXT.paused
              : "再開すると、今夜からあなたのAIがお相手と話します。"}
          設定から再開できます。
        </Notice>
      ) : null}

      {/* β版は首都圏から（設計判断 142）。首都圏の外の人には、その地域で始まったら知らせる */}
      {step.kind === "home" && prelaunch ? (
        <Notice
          title={
            inLaunchArea
              ? "β版の公開から、あなたのAIがお相手と話し始めます"
              : "お住まいの地域で始まったら、あなたのAIがお相手と話し始めます"
          }
        >
          {betaLaunchAreaNote(data.prefecture)}
          {inLaunchArea ? "公開したら、お知らせします。" : "始まったら、お知らせします。"}
        </Notice>
      ) : null}

      {step.kind === "home" && outsideArea && !data.paused ? (
        <Notice title={OUTSIDE_AREA_TEXT.title}>
          {outsideAreaNote(data.prefecture, data.serviceArea)}
          始まったら、お知らせします。
        </Notice>
      ) : null}

      {/* 返事待ちが上限に達して、毎晩のAIの会話を止めているとき（設計判断 124。Web のホームと同じ） */}
      {step.kind === "home" &&
      summary &&
      !prelaunch &&
      !outsideArea &&
      !data.paused &&
      data.pendingLimit !== null &&
      pendingLimitReached(summary.awaitingYou, data.pendingLimit) ? (
        <Notice title={PENDING_LIMIT_TEXT.title}>
          {PENDING_LIMIT_TEXT.body(data.pendingLimit)}
        </Notice>
      ) : null}

      {/* AIマッチングを待つ間は、あなたのAIの光の玉を出す（Web のホームと同じ。設計判断 117） */}
      {step.kind === "home" &&
      summary &&
      !prelaunch &&
      !outsideArea &&
      !data.paused &&
      summary.awaitingYou === 0 ? (
        <RiseIn delay={120}>
          <Card>
            <View style={styles.orbCard}>
              <AiOrb />
              <Text style={styles.cardTitle}>あなたのAIが、毎晩お相手と話してみます</Text>
              <Muted>
                AIマッチングしたら、お知らせします。あなたは待っているだけで大丈夫です。
              </Muted>
            </View>
          </Card>
        </RiseIn>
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
          <Stat
            label="AIマッチング"
            note="あなたの返事を待っているお相手"
            value={`${summary.awaitingYou}人`}
          />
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

      {step.kind === "unavailable" ? (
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
    case "home":
      if (data.summary && data.summary.awaitingYou > 0 && data.phase !== "prelaunch") {
        return "AIが先に話しておきました";
      }
      if (data.phase === "prelaunch") return "事前登録ありがとうございます";
      return isOutsideServiceArea(data.prefecture, data.serviceArea)
        ? OUTSIDE_AREA_TEXT.headline
        : "今夜もAIがお相手と話します";
  }
}

const useStyles = makeStyles((colors) => ({
  stack: { gap: space.lg },
  header: { gap: space.xs },
  greeting: { color: colors.muted, fontSize: font.small },
  headline: { color: colors.ink, fontSize: font.title, fontWeight: "800", lineHeight: 32 },
  cardTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  orbCard: { alignItems: "center", gap: space.sm, paddingVertical: space.sm },
}));

import { PATHS, type AppPath } from "@sakini/shared";
import { StyleSheet, Text, View } from "react-native";
import type { HomeData } from "@/lib/home";
import { colors, font, space } from "@/theme";
import { Button, Card, Muted, Notice, Stat } from "./ui";

type Props = {
  data: HomeData;
  onOpenWeb: (path: AppPath) => void;
  onSignOut: () => void;
};

/** ホームの中身（データを受け取って描くだけ。読み込みは src/app/index.tsx） */
export function HomeView({ data, onOpenWeb, onSignOut }: Props) {
  const { step, summary } = data;
  const prelaunch = data.phase === "prelaunch";

  return (
    <View style={styles.stack}>
      <View style={styles.header}>
        <Text style={styles.greeting}>
          {data.name ? `${data.greeting}、${data.name}さん` : data.greeting}
        </Text>
        <Text style={styles.headline} accessibilityRole="header">
          {headline(data)}
        </Text>
      </View>

      {step.kind === "continue_on_web" ? (
        <Card>
          <Text style={styles.cardTitle}>{step.title}</Text>
          <Text style={styles.body}>{step.description}</Text>
          <Muted>
            アプリでの登録の手続きは準備中です。いまは Web
            で続けてください（ブラウザでもう一度ログインします）。
          </Muted>
          <Button onPress={() => onOpenWeb(step.path)}>Web で続ける</Button>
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
          <Button variant="secondary" onPress={() => onOpenWeb(PATHS.contact)}>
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

      {step.kind === "home" && summary && !prelaunch ? (
        <Card>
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
          <Muted>
            お相手の紹介への返事とメッセージは、アプリでは準備中です。いまは Web
            でご覧ください（ブラウザでもう一度ログインします）。
          </Muted>
          <Button variant="secondary" onPress={() => onOpenWeb(PATHS.home)}>
            Web で見る
          </Button>
        </>
      ) : null}

      <Button variant="text" onPress={onSignOut}>
        ログアウト
      </Button>
    </View>
  );
}

function headline(data: HomeData): string {
  switch (data.step.kind) {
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
      return data.phase === "prelaunch"
        ? "事前登録ありがとうございます"
        : "今夜もAIがお相手と話します";
  }
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  header: { gap: space.xs },
  greeting: { color: colors.muted, fontSize: font.small },
  headline: { color: colors.ink, fontSize: font.title, fontWeight: "800", lineHeight: 32 },
  cardTitle: { color: colors.ink, fontSize: font.lead, fontWeight: "800" },
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
});

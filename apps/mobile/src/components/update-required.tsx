import { font, makeStyles } from "@/theme";
import { Brand, Card, Muted, Screen, Title } from "./ui";
import { Text } from "./text";

/**
 * アップデートのお願い（設計判断 78）。運営が決めた最低バージョンより古いアプリでは、この画面だけを出す。
 * ストアのアプリのページへのボタンは、パッケージ名（app.json の android.package）が決まってから足す
 */
export function UpdateRequired({ current, minimum }: { current: string; minimum: string }) {
  const styles = useStyles();
  return (
    <Screen>
      <Brand />
      <Title
        title="アップデートをお願いします"
        lead="新しいバージョンの Sakini が出ています。このバージョンのままではご利用いただけないため、Google Play（iPhone では App Store）でアップデートしてください。"
      />
      <Card>
        <Text style={styles.body}>いまのバージョン：{current}</Text>
        <Text style={styles.body}>必要なバージョン：{minimum} 以上</Text>
      </Card>
      <Muted>アップデートしたあとも、ログインの状態や登録の内容はそのまま使えます。</Muted>
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  body: { color: colors.ink, fontSize: font.body, lineHeight: 22 },
}));

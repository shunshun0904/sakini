import { Text } from "react-native";
import { Card, Notice, Screen, Title } from "./ui";

/** 設定（apps/mobile/.env）が足りないとき。開発する人向けの画面 */
export function ConfigError({ problems }: { problems: string[] }) {
  return (
    <Screen>
      <Title title="アプリの設定が足りません" lead="apps/mobile/.env を確かめてください。" />
      <Notice tone="danger">
        {problems.map((problem) => (
          <Text key={problem}>
            {problem}
            {"\n"}
          </Text>
        ))}
      </Notice>
      <Card>
        <Text>
          apps/mobile/.env.example を apps/mobile/.env
          に写して値を入れ、開発サーバーを動かし直してください。
        </Text>
      </Card>
    </Screen>
  );
}

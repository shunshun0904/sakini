import { View } from "react-native";
import { DISCOVER_TEXT, type DiscoverBonusResponse } from "@sakini/shared";
import { makeStyles, space } from "@/theme";
import { Button, Notice } from "./ui";

/**
 * ログインボーナスがたまったときの知らせ（設計判断 123。Web の components/login-bonus.tsx と同じ文言）。
 * ホームでは、さがすへ進むボタンも出す
 */
export function LoginBonusNotice({
  result,
  onOpenDiscover,
}: {
  result: DiscoverBonusResponse;
  onOpenDiscover?: () => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.box}>
      <Notice tone="ok" title="ログインボーナス">
        {DISCOVER_TEXT.bonusGranted(result.bonusPicks, result.maxBonusPicks)}
      </Notice>
      {onOpenDiscover ? (
        <Button variant="text" onPress={onOpenDiscover}>
          {DISCOVER_TEXT.openDiscover}
        </Button>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  box: { gap: space.xs },
}));

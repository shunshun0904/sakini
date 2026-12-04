import { splitPhrases } from "@sakini/shared";
import { Children, useState, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { font, makeStyles, space } from "@/theme";

/** 1マスの、文字の外の幅（ui.tsx の Checkbox の箱 24 と、箱と文字の間。下の half の右の余白） */
const CELL_CHROME = 24 + space.md + space.sm;

/** 文言の中で、いちばん長いまとまり（この中では改行しない。設計判断 186）の文字数 */
export function longestPhraseLength(labels: readonly string[]): number {
  let longest = 0;
  for (const label of labels) {
    for (const phrase of splitPhrases(label)) {
      longest = Math.max(longest, [...phrase.trim()].length);
    }
  }
  return longest;
}

/**
 * チェックの選択肢（Checkbox）を2列に並べる。いちばん長いまとまり（「スポーツ観戦」など）が1マスに1行で
 * 入らない幅なら、1列にする。端末の文字の大きさの設定も含めて測る（Web の質問票の @container と同じ考え。
 * 設計判断 186・187）
 */
export function ChoiceGrid({
  labels,
  testID,
  children,
}: {
  /** 並べる選択肢の文言（幅の計算に使う） */
  labels: readonly string[];
  testID?: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  // 漢字・かなは1字が文字の大きさと同じ幅（英数字はもっと狭いので、多めに見積もる）
  const needed = longestPhraseLength(labels) * font.body * fontScale;
  // 幅を測る前は2列にする
  const twoColumns = width === 0 || width / 2 - CELL_CHROME >= needed;
  return (
    <View
      testID={testID}
      style={styles.grid}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {Children.map(children, (child) => (
        <View style={twoColumns ? styles.half : styles.full}>{child}</View>
      ))}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: space.md },
  half: { width: "50%", paddingRight: space.sm },
  full: { width: "100%" },
}));

import { useRef, useState } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COUNTERPART_PROFILE_TEXT as TEXT } from "@sakini/shared";
import { makeStyles, radius, space } from "@/theme";
import { Text } from "./text";

/**
 * 画面いっぱいの写真（Web の components/photo-gallery.tsx と同じ。設計判断 243）。切り抜かずに見せ、
 * 横に送るか前後のボタンで替える。大きく見るときも同じ画像を使うので、読み込みは増えない
 */
export function PhotoViewer({
  name,
  urls,
  start,
  onClose,
}: {
  name: string;
  urls: string[];
  /** 最初に出す写真（0から）。null なら閉じている */
  start: number | null;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={start !== null}
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      {start !== null ? <Viewer name={name} urls={urls} start={start} onClose={onClose} /> : null}
    </Modal>
  );
}

function Viewer({
  name,
  urls,
  start,
  onClose,
}: {
  name: string;
  urls: string[];
  start: number;
  onClose: () => void;
}) {
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [current, setCurrent] = useState(start);

  function go(index: number) {
    setCurrent(index);
    scrollRef.current?.scrollTo({ x: width * index, animated: true });
  }

  return (
    <View style={styles.screen} accessibilityViewIsModal>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        contentOffset={{ x: width * start, y: 0 }}
        // Android では contentOffset が効かないことがあるので、並べ終えたときにも合わせる
        onLayout={() => scrollRef.current?.scrollTo({ x: width * current, animated: false })}
        onMomentumScrollEnd={(e) =>
          setCurrent(Math.round(e.nativeEvent.contentOffset.x / Math.max(width, 1)))
        }
      >
        {urls.map((url, i) => (
          <Image
            key={url}
            source={{ uri: url }}
            style={{ width, height }}
            resizeMode="contain"
            accessible
            accessibilityLabel={TEXT.photo(name, i + 1)}
          />
        ))}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={TEXT.close}
        onPress={onClose}
        style={[styles.round, styles.close, { top: insets.top + space.md }]}
      >
        <Text style={styles.sign}>✕</Text>
      </Pressable>
      {urls.length > 1 ? (
        <View style={[styles.pager, { bottom: insets.bottom + space.lg }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={TEXT.previous}
            accessibilityState={{ disabled: current === 0 }}
            disabled={current === 0}
            onPress={() => go(current - 1)}
            style={[styles.round, current === 0 && styles.off]}
          >
            <Text style={styles.sign}>‹</Text>
          </Pressable>
          <Text style={styles.count} accessibilityLiveRegion="polite">
            {`${current + 1} / ${urls.length}`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={TEXT.next}
            accessibilityState={{ disabled: current === urls.length - 1 }}
            disabled={current === urls.length - 1}
            onPress={() => go(current + 1)}
            style={[styles.round, current === urls.length - 1 && styles.off]}
          >
            <Text style={styles.sign}>›</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  // 写真を見る画面は、明暗によらず黒（写真の色が変わって見えないように）
  screen: { flex: 1, backgroundColor: "#000000" },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(44,49,53,0.7)",
  },
  close: { position: "absolute", right: space.md },
  sign: { color: colors.white, fontSize: 24, lineHeight: 28, fontWeight: "700" },
  pager: {
    position: "absolute",
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.lg,
  },
  count: {
    color: colors.white,
    backgroundColor: "rgba(44,49,53,0.7)",
    fontSize: 14,
    fontWeight: "700",
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    overflow: "hidden",
  },
  off: { opacity: 0.3 },
}));

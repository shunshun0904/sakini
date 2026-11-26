import { Image, View, type StyleProp, type ViewStyle } from "react-native";
import { makeStyles, useColors } from "@/theme";
import { Text } from "./text";

function initial(name: string): string {
  return name.slice(0, 1) || "？";
}

/**
 * 丸い顔写真（Web の components/avatar.tsx と同じ）。写真がないときは、名前の頭文字をティールの丸に出す。
 * 名前を横に表示するので、読み上げでは写真を飛ばす。
 */
export function Avatar({
  name,
  url,
  size = 48,
  ring = false,
}: {
  name: string;
  url: string | null;
  size?: number;
  ring?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const shape = {
    width: size,
    height: size,
    borderRadius: size / 2,
    ...(ring ? { borderWidth: 4, borderColor: colors.white } : {}),
  };
  if (url) {
    return (
      <Image
        source={{ uri: url }}
        style={[styles.image, shape]}
        accessible={false}
        importantForAccessibility="no"
      />
    );
  }
  return (
    <View
      style={[styles.placeholder, shape]}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.initial, { fontSize: Math.round(size * 0.42) }]}>{initial(name)}</Text>
    </View>
  );
}

/** 大きい写真（お相手のカードとプロフィール）。写真がないときは頭文字を大きく出す */
export function ProfilePhoto({
  name,
  url,
  label,
  aspectRatio = 4 / 5,
  style,
}: {
  name: string;
  url: string | null;
  /** 読み上げる説明（「〇〇さんの写真 1」など）。なければ読み上げで飛ばす */
  label?: string;
  aspectRatio?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  if (url) {
    return (
      <View style={[styles.frame, { aspectRatio }, style]}>
        <Image
          source={{ uri: url }}
          style={styles.fill}
          resizeMode="cover"
          accessible={Boolean(label)}
          {...(label
            ? { accessibilityLabel: label }
            : { importantForAccessibility: "no" as const })}
        />
      </View>
    );
  }
  return (
    <View
      style={[styles.frame, styles.placeholder, { aspectRatio }, style]}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={styles.bigInitial}>{initial(name)}</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  image: { backgroundColor: colors.line },
  placeholder: {
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  initial: { color: colors.white, fontWeight: "800" },
  frame: { width: "100%", overflow: "hidden", backgroundColor: colors.line },
  fill: { width: "100%", height: "100%" },
  bigInitial: { color: colors.white, fontSize: 72, fontWeight: "800" },
}));

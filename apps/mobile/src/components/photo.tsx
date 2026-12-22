import { COUNTERPART_PROFILE_TEXT } from "@sakini/shared";
import { Image, View, type StyleProp, type ViewStyle } from "react-native";
import { makeStyles, space, useColors } from "@/theme";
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

/**
 * 大きい写真（お相手のカードとプロフィール）。写真がないときは、やわらかい地に頭文字の丸を置き、
 * 写真を登録していないだけと分かるようにひとこと添える（設計判断 243）
 */
export function ProfilePhoto({
  name,
  url,
  label,
  aspectRatio = 4 / 5,
  note = true,
  style,
}: {
  name: string;
  url: string | null;
  /** 読み上げる説明（「〇〇さんの写真 1」など）。なければ読み上げで飛ばす */
  label?: string;
  aspectRatio?: number;
  /** 「写真はまだありません」を出すか（関係が終わって見えないときと、小さいカードでは出さない） */
  note?: boolean;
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
    <View style={[styles.frame, { aspectRatio }, style]}>
      <PhotoPlaceholder name={name} note={note} />
    </View>
  );
}

/** 写真がないときの大きな背景（Web の components/avatar.tsx の PhotoPlaceholder と同じ）。枠いっぱいに広がる */
export function PhotoPlaceholder({ name, note = true }: { name: string; note?: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.fill, styles.empty]}>
      <View
        style={styles.emptyCircle}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={styles.emptyInitial}>{initial(name)}</Text>
      </View>
      {note ? <Text style={styles.emptyNote}>{COUNTERPART_PROFILE_TEXT.noPhoto}</Text> : null}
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
  empty: {
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    backgroundColor: colors.brandSoft,
  },
  emptyCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.brand,
  },
  emptyInitial: { color: colors.white, fontSize: 36, fontWeight: "800" },
  emptyNote: { color: colors.brandStrong, fontSize: 12, fontWeight: "700" },
}));

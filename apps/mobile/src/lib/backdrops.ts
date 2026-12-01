import type { ImageSourcePropType } from "react-native";

/**
 * 質問票の背景の写真（架空の人物をぼかした画像。設計判断 136）。
 * 名前は @sakini/shared の BACKDROPS と同じ。画像は Web の public/backdrops と同じもの
 */
const SOURCES: Record<string, ImageSourcePropType> = {
  "female-1": require("../../assets/backdrops/female-1.jpg"),
  "female-2": require("../../assets/backdrops/female-2.jpg"),
  "female-3": require("../../assets/backdrops/female-3.jpg"),
  "female-4": require("../../assets/backdrops/female-4.jpg"),
  "female-5": require("../../assets/backdrops/female-5.jpg"),
  "female-6": require("../../assets/backdrops/female-6.jpg"),
  "female-7": require("../../assets/backdrops/female-7.jpg"),
  "female-8": require("../../assets/backdrops/female-8.jpg"),
  "male-1": require("../../assets/backdrops/male-1.jpg"),
  "male-2": require("../../assets/backdrops/male-2.jpg"),
};

export function backdropSource(name: string | null): ImageSourcePropType | null {
  return name ? (SOURCES[name] ?? null) : null;
}

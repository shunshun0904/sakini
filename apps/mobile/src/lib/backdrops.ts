import type { ImageSourcePropType } from "react-native";

/** 背景のシャボン玉に入れる写真（key は写真の名前） */
export type BackdropPhoto = { key: string; source: ImageSourcePropType };

/**
 * 質問票の背景のシャボン玉に入れる写真（架空の人物の顔のまわりを切り出し、ぼかした画像。設計判断 136・173・223）。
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
  "male-3": require("../../assets/backdrops/male-3.jpg"),
  "male-4": require("../../assets/backdrops/male-4.jpg"),
  "male-5": require("../../assets/backdrops/male-5.jpg"),
  "male-6": require("../../assets/backdrops/male-6.jpg"),
  "male-7": require("../../assets/backdrops/male-7.jpg"),
  "male-8": require("../../assets/backdrops/male-8.jpg"),
};

const cache = new Map<string, readonly BackdropPhoto[]>();

/**
 * 名前の並びの写真（知らない名前は飛ばす）。同じ並びには同じ配列を返す
 * （useScreenBackdrop に渡したとき、描き直すたびに敷き直さないように）
 */
export function backdropPhotos(names: readonly string[]): readonly BackdropPhoto[] {
  const key = names.join(",");
  let photos = cache.get(key);
  if (!photos) {
    photos = names.flatMap((name) => {
      const source = SOURCES[name];
      return source ? [{ key: name, source }] : [];
    });
    cache.set(key, photos);
  }
  return photos;
}

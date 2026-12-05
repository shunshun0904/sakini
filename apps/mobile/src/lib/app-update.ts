import * as Updates from "expo-updates";
import { currentAppVersion } from "./app-version";
import { formatDateTime } from "./format";

/** いま動いているアプリの中身（EAS Update。設計判断 200） */
export type RunningUpdate = {
  /** 更新を受け取れるビルドか（開発中と Expo Go では false） */
  isEnabled: boolean;
  /** ビルドに入っていた中身で動いているか（届いた更新で動いていれば false） */
  isEmbeddedLaunch: boolean;
  /** 動いている中身を作った日時 */
  createdAt: Date | null;
};

export function runningUpdate(): RunningUpdate {
  return {
    isEnabled: Updates.isEnabled,
    isEmbeddedLaunch: Updates.isEmbeddedLaunch,
    createdAt: Updates.createdAt,
  };
}

/**
 * 設定の画面の下に出すバージョン。届いた更新で動いているときは、その更新を出した日時も添える
 * （試験用のアプリで、最新の中身になっているかを確かめるため。更新は、次に開いたときに反映される）
 */
export function appVersionLabel(
  version: string = currentAppVersion(),
  update: RunningUpdate = runningUpdate(),
): string {
  if (update.isEnabled && !update.isEmbeddedLaunch && update.createdAt) {
    return `バージョン ${version}（${formatDateTime(update.createdAt.toISOString())} の更新）`;
  }
  return `バージョン ${version}`;
}

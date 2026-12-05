import { createContext, useContext, useEffect } from "react";

/**
 * アプリの利用状況の計測（Google アナリティクス for Firebase。設計判断 134。Web の GA4 は設計判断 121）。
 * GA の規約は、個人を特定できる情報を Google に送ることを禁じている。利用者 ID・メールアドレス・お相手の情報は送らない。
 * アプリから送るのは、開いた画面の名前（Expo Router のファイルの並び。番号は [matchId] のような決まった文字のまま）と、
 * 登録の質問票で何問目を開いたか（何問目と段の名前だけで、答えの中身は送らない。設計判断 136）で、
 * ほかは Firebase が自動で集めるもの（アプリごとの ID・広告 ID・端末の種類・おおよその地域など。docs/deployment.md）。
 * firebase.json で、起動したときの自動の収集・端末の ID（SSAID）の収集・画面の自動の記録を止めてあり、
 * Firebase の設定ファイルを入れたビルドで、開発用でないときだけ、アプリが収集を始める（firebase-analytics.ts）。
 * ここは Firebase を読み込まない（テストで読み込まないため）
 */

export type AnalyticsClient = {
  /** 収集を始める・止める（Firebase が覚えておき、次に開いたときもそのまま） */
  setCollectionEnabled(enabled: boolean): Promise<void>;
  /** 開いた画面の名前を送る */
  logScreenView(name: string): Promise<void>;
  /** 登録の質問票で、何問目（1から）と、その段の名前（basic など）を開いたかを送る。答えの中身は送らない */
  logQuestionnaireQuestion(questionNumber: number, stepId: string): Promise<void>;
};

/** 計測の client を画面に渡す（計測しないビルドとテストでは null で、何も送らない） */
export const AnalyticsContext = createContext<AnalyticsClient | null>(null);

export function useAnalytics(): AnalyticsClient | null {
  return useContext(AnalyticsContext);
}

/** UUID の形。画面の名前はファイルの並びなので入らないはずだが、画面を足したときの漏れを防ぐ */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** 画面の名前の長さ（GA のイベントの値の長さには上限があるので、長すぎる名前は切る） */
const MAX_NAME_LENGTH = 100;

/**
 * 送る画面の名前。Expo Router の useSegments（ファイルの並び。値ではなく [matchId] のような名前）から、
 * グループ（(tabs) など）を除いてつなぐ。ホームのタブ（(tabs)/index）は、Web と同じ /home にする
 */
export function screenNameOf(segments: readonly string[]): string {
  const parts = segments.filter((segment) => !/^\(.+\)$/.test(segment));
  const name = parts.length > 0 ? `/${parts.join("/")}` : "/home";
  return name.replace(UUID, "[id]").slice(0, MAX_NAME_LENGTH);
}

/**
 * Firebase に触ってよいか：Android・iOS のビルドで、Expo Go（ネイティブのモジュールがない）でないとき。
 * ビルドに Firebase の設定ファイルを入れたかは、Firebase が始まっているかで確かめる（firebase-analytics.ts）。
 * app.config.ts の extra で渡さないのは、アプリの更新（EAS Update）が届くと、extra が更新を出した時の値
 * （設定ファイルを読まない）に替わるため（設計判断 200）
 */
export function canUseFirebase(platform: string, inExpoGo: boolean): boolean {
  return (platform === "android" || platform === "ios") && !inExpoGo;
}

/** 開いている画面が変わるたびに、画面の名前を送る（計測しないビルドでは client が null で、何もしない） */
export function useScreenTracking(
  client: AnalyticsClient | null,
  segments: readonly string[],
): void {
  const name = screenNameOf(segments);
  useEffect(() => {
    if (!client) return;
    client.logScreenView(name).catch(() => undefined);
  }, [client, name]);
}

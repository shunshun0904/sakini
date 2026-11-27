import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * アプリの設定。app.json に、ビルドの時の環境変数で決まる値を重ねる（設計判断 99）。
 *   SAKINI_ANDROID_PACKAGE  Android のパッケージ名（例：jp.example.sakini。一度公開したら変えない）
 *   SAKINI_IOS_BUNDLE_ID    iOS のバンドル ID
 *   EXPO_PUBLIC_WEB_URL     Web の URL。https で、アプリの ID もあるときだけ、そのドメインの招待リンクや
 *                           メールのリンクをアプリで開く（Android の App Links・iOS のユニバーサルリンク）
 *   EAS_PROJECT_ID          EAS のプロジェクト ID。あるときだけ、アプリのプッシュ通知の宛先（Expo の push token）を
 *                           作ってサーバーに登録する（extra.eas.projectId。設計判断 102）
 *   GOOGLE_SERVICES_JSON    Firebase の Android の設定ファイル（google-services.json）の場所。EAS では、ファイルの
 *                           環境変数として入れる。あるときだけ、Google アナリティクス（Firebase）を入れる
 *                           （extra.firebaseAnalytics。設計判断 134。送るものの決まりは firebase.json と src/lib/analytics.ts）
 * アプリで開く道のりは packages/shared/src/app-links.ts と同じにする（テストで確かめる）。
 * Web は /.well-known/assetlinks.json と apple-app-site-association で、このアプリを認める
 */
export const APP_LINK_EXACT_PATHS = ["/home", "/proposals", "/messages", "/settings"];
export const APP_LINK_PATH_PREFIXES = ["/invite/", "/proposals/", "/messages/"];

/** https の Web の URL のドメイン（それ以外は null。開発中の http ではリンクを結び付けない） */
export function appLinkHost(webUrl: string | undefined): string | null {
  const match = /^https:\/\/([^/?#]+)/i.exec(webUrl?.trim() ?? "");
  return match?.[1] ?? null;
}

export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const host = appLinkHost(process.env.EXPO_PUBLIC_WEB_URL);
  const androidPackage = process.env.SAKINI_ANDROID_PACKAGE?.trim() || undefined;
  const iosBundle = process.env.SAKINI_IOS_BUNDLE_ID?.trim() || undefined;
  const easProjectId = process.env.EAS_PROJECT_ID?.trim() || undefined;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim() || undefined;
  return {
    ...config,
    name: config.name ?? "Sakini",
    slug: config.slug ?? "sakini",
    extra: {
      ...config.extra,
      ...(easProjectId ? { eas: { ...config.extra?.eas, projectId: easProjectId } } : {}),
      // アプリは、これが true のときだけ Google アナリティクスを使う（設定ファイルのないビルドでは送らない）
      firebaseAnalytics: googleServicesFile !== undefined,
    },
    // Firebase の設定ファイルを入れるときだけ、Firebase のネイティブの設定を足す（ファイルがないとビルドが止まるため）
    ...(googleServicesFile
      ? { plugins: [...(config.plugins ?? []), "@react-native-firebase/app"] }
      : {}),
    ios: {
      ...config.ios,
      ...(iosBundle ? { bundleIdentifier: iosBundle } : {}),
      ...(host && iosBundle ? { associatedDomains: [`applinks:${host}`] } : {}),
    },
    android: {
      ...config.android,
      ...(androidPackage ? { package: androidPackage } : {}),
      ...(googleServicesFile ? { googleServicesFile } : {}),
      ...(host && androidPackage
        ? {
            intentFilters: [
              {
                action: "VIEW",
                autoVerify: true,
                data: [
                  ...APP_LINK_EXACT_PATHS.map((path) => ({ scheme: "https", host, path })),
                  ...APP_LINK_PATH_PREFIXES.map((pathPrefix) => ({
                    scheme: "https",
                    host,
                    pathPrefix,
                  })),
                ],
                category: ["BROWSABLE", "DEFAULT"],
              },
            ],
          }
        : {}),
    },
  };
}

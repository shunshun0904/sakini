import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * アプリの設定。app.json に、ビルドの時の環境変数で決まる値を重ねる（設計判断 99）。
 *   SAKINI_ANDROID_PACKAGE  Android のパッケージ名（例：jp.example.sakini。一度公開したら変えない）
 *   SAKINI_IOS_BUNDLE_ID    iOS のバンドル ID
 *   EXPO_PUBLIC_WEB_URL     Web の URL。https で、アプリの ID もあるときだけ、そのドメインの招待リンクや
 *                           メールのリンクをアプリで開く（Android の App Links・iOS のユニバーサルリンク）
 *   EAS_PROJECT_ID          EAS のプロジェクト ID。あるときだけ、アプリのプッシュ通知の宛先（Expo の push token）を
 *                           作ってサーバーに登録し（extra.eas.projectId。設計判断 102）、アプリの更新（EAS Update）を
 *                           受け取る（updates.url。届くのは同じ version のビルドだけ。設計判断 200）
 *   GOOGLE_SERVICES_JSON    Firebase の Android の設定ファイル（google-services.json）の場所。EAS では、ファイルの
 *                           環境変数として入れる。あるときだけ、Firebase のネイティブの設定を入れる。アプリは、Firebase が
 *                           始まっているかで Google アナリティクスを使うかを決める（設計判断 134・200。extra で渡さないのは、
 *                           更新が届くと extra が更新を出した時の値に替わるため。送るものの決まりは firebase.json と
 *                           src/lib/analytics.ts）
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
  // EAS Build（EAS_BUILD が "true"）では、プロジェクト ID がないと、更新を受け取れず通知も届かないアプリが
  // 黙ってできるので止める。ビルドは GitHub の値を使わず、EAS の環境の値だけで作るため（設計判断 200）
  if (process.env.EAS_BUILD === "true" && !easProjectId) {
    throw new Error(
      "EAS の環境（production）に EAS_PROJECT_ID がありません。EAS のプロジェクトの ID を入れてから、" +
        "作り直してください（docs/deployment.md の 3.15）。",
    );
  }
  return {
    ...config,
    name: config.name ?? "Sakini",
    slug: config.slug ?? "sakini",
    extra: {
      ...config.extra,
      ...(easProjectId ? { eas: { ...config.extra?.eas, projectId: easProjectId } } : {}),
    },
    // アプリの更新（EAS Update）の受け取り先。EAS の CLI は、この形（末尾の / なし）でないと受け付けない（設計判断 200）
    ...(easProjectId
      ? { updates: { ...config.updates, url: `https://u.expo.dev/${easProjectId}` } }
      : {}),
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

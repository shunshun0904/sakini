import { APP_LINK_EXACT_PATHS, APP_LINK_PATH_PREFIXES } from "@sakini/shared";
import appConfig, {
  APP_LINK_EXACT_PATHS as CONFIG_EXACT,
  APP_LINK_PATH_PREFIXES as CONFIG_PREFIXES,
  appLinkHost,
} from "../../app.config";
import { appPathFromLink, isOAuthCallbackLink } from "./app-links";

describe("リンクでアプリを開く（設計判断 99）", () => {
  it("Web の URL を、アプリの画面の場所に直す", () => {
    expect(appPathFromLink("https://sakini.example.jp/home")).toBe("/");
    expect(appPathFromLink("https://sakini.example.jp/home/")).toBe("/");
    expect(appPathFromLink("https://sakini.example.jp/invite/AB12CD34")).toBe("/invite/AB12CD34");
    expect(appPathFromLink("https://sakini.example.jp/proposals/p1?from=mail")).toBe(
      "/proposals/p1?from=mail",
    );
    expect(appPathFromLink("https://sakini.example.jp/messages/m1")).toBe("/messages/m1");
    expect(appPathFromLink("https://sakini.example.jp/settings")).toBe("/settings");
  });

  it("アプリで開くと決めていない Web の画面は、ホームを開く（支払いの画面へは行かない。設計判断 70）", () => {
    expect(appPathFromLink("https://sakini.example.jp/pricing")).toBe("/");
    expect(appPathFromLink("https://sakini.example.jp/settings/billing")).toBe("/");
    expect(appPathFromLink("https://sakini.example.jp")).toBe("/");
  });

  it("sakini:// のリンクと、アプリの中の道のりはそのまま", () => {
    expect(appPathFromLink("sakini://proposals")).toBe("sakini://proposals");
    expect(appPathFromLink("/messages/m1")).toBe("/messages/m1");
  });

  it("Google でのログインから戻るリンクを見分ける（画面は移さない。設計判断 210）", () => {
    expect(isOAuthCallbackLink("sakini://auth/callback?code=abc")).toBe(true);
    expect(isOAuthCallbackLink("sakini://auth/callback#error=access_denied")).toBe(true);
    expect(isOAuthCallbackLink("sakini://auth/callback")).toBe(true);
    expect(isOAuthCallbackLink("exp://192.168.1.10:8081/--/auth/callback?code=abc")).toBe(true);
    expect(isOAuthCallbackLink("/auth/callback?code=abc")).toBe(true);
    // ほかのリンクと、Web の /auth/callback（https）は違う
    expect(isOAuthCallbackLink("sakini://proposals")).toBe(false);
    expect(isOAuthCallbackLink("sakini://notauth/callback")).toBe(false);
    expect(isOAuthCallbackLink("sakini://auth/callback/extra")).toBe(false);
    expect(isOAuthCallbackLink("https://sakini.example.jp/auth/callback?code=abc")).toBe(false);
  });

  it("アプリの設定の道のりは、共有の一覧と同じ", () => {
    expect(CONFIG_EXACT).toEqual([...APP_LINK_EXACT_PATHS]);
    expect(CONFIG_PREFIXES).toEqual([...APP_LINK_PATH_PREFIXES]);
  });
});

describe("アプリの設定（app.config.ts）", () => {
  const base = { name: "Sakini", slug: "sakini", android: { adaptiveIcon: {} }, ios: {} };
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("https の Web の URL とパッケージ名があるときだけ、App Links を結び付ける", () => {
    expect(appLinkHost("http://192.168.0.10:3000")).toBeNull();
    expect(appLinkHost("https://sakini.example.jp/")).toBe("sakini.example.jp");

    process.env.EXPO_PUBLIC_WEB_URL = "https://sakini.example.jp";
    delete process.env.SAKINI_ANDROID_PACKAGE;
    expect(appConfig({ config: base } as never).android?.intentFilters).toBeUndefined();

    process.env.SAKINI_ANDROID_PACKAGE = "jp.example.sakini";
    const config = appConfig({ config: base } as never);
    expect(config.android?.package).toBe("jp.example.sakini");
    const filter = config.android?.intentFilters?.[0];
    expect(filter?.autoVerify).toBe(true);
    const data = Array.isArray(filter?.data) ? filter.data : [];
    expect(data).toContainEqual({ scheme: "https", host: "sakini.example.jp", path: "/home" });
    expect(data).toContainEqual({
      scheme: "https",
      host: "sakini.example.jp",
      pathPrefix: "/invite/",
    });
    // 元の設定（アイコンなど）は残す
    expect(config.android?.adaptiveIcon).toEqual({});
  });

  it("Firebase の設定ファイルがあるときだけ、Firebase のネイティブの設定を足す（設計判断 134・200）", () => {
    const withPlugins = { ...base, plugins: ["expo-router"], extra: { other: 1 } };
    delete process.env.GOOGLE_SERVICES_JSON;
    const without = appConfig({ config: withPlugins } as never);
    expect(without.extra?.other).toBe(1);
    expect(without.plugins).toEqual(["expo-router"]);
    expect(without.android?.googleServicesFile).toBeUndefined();

    process.env.GOOGLE_SERVICES_JSON = "/tmp/eas/google-services.json";
    const config = appConfig({ config: withPlugins } as never);
    expect(config.plugins).toEqual(["expo-router", "@react-native-firebase/app"]);
    expect(config.android?.googleServicesFile).toBe("/tmp/eas/google-services.json");
    // 使うかはアプリが Firebase の状態で決める。extra は更新が届くと替わるので、印を入れない
    expect(config.extra).toEqual(without.extra);
  });

  it("EAS のプロジェクト ID があるときだけ、プッシュ通知の宛先を作り、アプリの更新を受け取る（設計判断 102・200）", () => {
    delete process.env.EAS_PROJECT_ID;
    const without = appConfig({ config: base } as never);
    expect(without.extra?.eas).toBeUndefined();
    expect(without.updates).toBeUndefined();

    process.env.EAS_PROJECT_ID = " project-1 ";
    const config = appConfig({
      config: { ...base, updates: { fallbackToCacheTimeout: 0 } },
    } as never);
    expect(config.extra?.eas).toEqual({ projectId: "project-1" });
    // EAS の CLI は、この形（末尾の / なし）でないと受け付けない
    expect(config.updates).toEqual({
      fallbackToCacheTimeout: 0,
      url: "https://u.expo.dev/project-1",
    });
  });

  it("EAS Build でプロジェクト ID がないときは止める（更新を受け取れないアプリを黙って作らない。設計判断 200）", () => {
    delete process.env.EAS_PROJECT_ID;
    delete process.env.EAS_BUILD;
    expect(appConfig({ config: base } as never).updates).toBeUndefined();

    process.env.EAS_BUILD = "true";
    expect(() => appConfig({ config: base } as never)).toThrow(
      "EAS の環境（production）に EAS_PROJECT_ID がありません",
    );
    process.env.EAS_PROJECT_ID = "project-1";
    expect(appConfig({ config: base } as never).updates?.url).toBe("https://u.expo.dev/project-1");
  });

  it("iOS はバンドル ID があるときだけ、ユニバーサルリンクのドメインを付ける", () => {
    process.env.EXPO_PUBLIC_WEB_URL = "https://sakini.example.jp";
    process.env.SAKINI_IOS_BUNDLE_ID = "jp.example.sakini";
    const config = appConfig({ config: base } as never);
    expect(config.ios?.bundleIdentifier).toBe("jp.example.sakini");
    expect(config.ios?.associatedDomains).toEqual(["applinks:sakini.example.jp"]);
  });
});

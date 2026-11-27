import { APP_LINK_EXACT_PATHS, APP_LINK_PATH_PREFIXES } from "@sakini/shared";
import appConfig, {
  APP_LINK_EXACT_PATHS as CONFIG_EXACT,
  APP_LINK_PATH_PREFIXES as CONFIG_PREFIXES,
  appLinkHost,
} from "../../app.config";
import { appPathFromLink } from "./app-links";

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

  it("Firebase の設定ファイルがあるときだけ、Google アナリティクスを入れる（設計判断 134）", () => {
    const withPlugins = { ...base, plugins: ["expo-router"], extra: { other: 1 } };
    delete process.env.GOOGLE_SERVICES_JSON;
    const without = appConfig({ config: withPlugins } as never);
    expect(without.extra?.firebaseAnalytics).toBe(false);
    expect(without.extra?.other).toBe(1);
    expect(without.plugins).toEqual(["expo-router"]);
    expect(without.android?.googleServicesFile).toBeUndefined();

    process.env.GOOGLE_SERVICES_JSON = "/tmp/eas/google-services.json";
    process.env.EAS_PROJECT_ID = "project-1";
    const config = appConfig({ config: withPlugins } as never);
    expect(config.extra?.firebaseAnalytics).toBe(true);
    expect(config.extra?.eas).toEqual({ projectId: "project-1" });
    expect(config.plugins).toEqual(["expo-router", "@react-native-firebase/app"]);
    expect(config.android?.googleServicesFile).toBe("/tmp/eas/google-services.json");
  });

  it("iOS はバンドル ID があるときだけ、ユニバーサルリンクのドメインを付ける", () => {
    process.env.EXPO_PUBLIC_WEB_URL = "https://sakini.example.jp";
    process.env.SAKINI_IOS_BUNDLE_ID = "jp.example.sakini";
    const config = appConfig({ config: base } as never);
    expect(config.ios?.bundleIdentifier).toBe("jp.example.sakini");
    expect(config.ios?.associatedDomains).toEqual(["applinks:sakini.example.jp"]);
  });
});

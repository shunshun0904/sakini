import { parseConfig } from "./env";

const valid = {
  supabaseUrl: "https://abcdefgh.supabase.co",
  supabasePublishableKey: "sb_publishable_xxx",
  webUrl: "https://sakini.example.jp/",
};

describe("parseConfig", () => {
  it("正しい値なら設定を返し、Web の URL の末尾の / を取る", () => {
    const result = parseConfig(valid, { requireHttps: true });
    expect(result).toEqual({
      ok: true,
      config: {
        ...valid,
        webUrl: "https://sakini.example.jp",
        captchaEnabled: false,
        googleAuthEnabled: false,
        lineAuthEnabled: false,
        xAuthEnabled: false,
        facebookAuthEnabled: false,
        appleAuthEnabled: false,
      },
    });
  });

  it("CAPTCHA は EXPO_PUBLIC_CAPTCHA_ENABLED が true のときだけ使う（設計判断 109）", () => {
    const on = parseConfig({ ...valid, captchaEnabled: "true" }, { requireHttps: true });
    const off = parseConfig({ ...valid, captchaEnabled: "1" }, { requireHttps: true });
    expect(on.ok && on.config.captchaEnabled).toBe(true);
    expect(off.ok && off.config.captchaEnabled).toBe(false);
  });

  it("Google のボタンは EXPO_PUBLIC_AUTH_GOOGLE_ENABLED が true のときだけ出す（設計判断 210）", () => {
    const on = parseConfig({ ...valid, googleAuthEnabled: "true" }, { requireHttps: true });
    const off = parseConfig({ ...valid, googleAuthEnabled: "yes" }, { requireHttps: true });
    expect(on.ok && on.config.googleAuthEnabled).toBe(true);
    expect(off.ok && off.config.googleAuthEnabled).toBe(false);
  });

  it("LINE のボタンは EXPO_PUBLIC_AUTH_LINE_ENABLED が true のときだけ出す（設計判断 212）", () => {
    const on = parseConfig({ ...valid, lineAuthEnabled: "true" }, { requireHttps: true });
    const off = parseConfig({ ...valid, lineAuthEnabled: "TRUE" }, { requireHttps: true });
    expect(on.ok && on.config.lineAuthEnabled).toBe(true);
    expect(off.ok && off.config.lineAuthEnabled).toBe(false);
  });

  it("X のボタンは EXPO_PUBLIC_AUTH_X_ENABLED が true のときだけ出す（設計判断 213）", () => {
    const on = parseConfig({ ...valid, xAuthEnabled: "true" }, { requireHttps: true });
    const off = parseConfig({ ...valid, xAuthEnabled: "on" }, { requireHttps: true });
    expect(on.ok && on.config.xAuthEnabled).toBe(true);
    expect(off.ok && off.config.xAuthEnabled).toBe(false);
  });

  it("Facebook のボタンは EXPO_PUBLIC_AUTH_FACEBOOK_ENABLED が true のときだけ出す（設計判断 214）", () => {
    const on = parseConfig({ ...valid, facebookAuthEnabled: "true" }, { requireHttps: true });
    const off = parseConfig({ ...valid, facebookAuthEnabled: "1" }, { requireHttps: true });
    expect(on.ok && on.config.facebookAuthEnabled).toBe(true);
    expect(off.ok && off.config.facebookAuthEnabled).toBe(false);
  });

  it("Apple のボタンは EXPO_PUBLIC_AUTH_APPLE_ENABLED が true のときだけ出す（設計判断 215）", () => {
    const on = parseConfig({ ...valid, appleAuthEnabled: "true" }, { requireHttps: true });
    const off = parseConfig({ ...valid, appleAuthEnabled: "TRUE" }, { requireHttps: true });
    expect(on.ok && on.config.appleAuthEnabled).toBe(true);
    expect(off.ok && off.config.appleAuthEnabled).toBe(false);
  });

  it("入っていない値を名前で知らせる", () => {
    const result = parseConfig(
      { supabaseUrl: undefined, supabasePublishableKey: "", webUrl: valid.webUrl },
      { requireHttps: true },
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        "EXPO_PUBLIC_SUPABASE_URL が入っていません",
        "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY が入っていません",
      ],
    });
  });

  it("公開するアプリでは http の URL を受け付けない（開発中は受け付ける）", () => {
    const local = {
      ...valid,
      supabaseUrl: "http://192.168.1.10:54321",
      webUrl: "http://192.168.1.10:3000",
    };
    const release = parseConfig(local, { requireHttps: true });
    expect(release.ok).toBe(false);
    if (!release.ok) {
      expect(release.problems).toContain("EXPO_PUBLIC_SUPABASE_URL は https の URL にしてください");
    }
    expect(parseConfig(local, { requireHttps: false }).ok).toBe(true);
  });

  it("URL でない値は受け付けない", () => {
    const result = parseConfig({ ...valid, webUrl: "sakini.example.jp" }, { requireHttps: false });
    expect(result).toEqual({
      ok: false,
      problems: ["EXPO_PUBLIC_WEB_URL は http か https の URL にしてください"],
    });
  });
});

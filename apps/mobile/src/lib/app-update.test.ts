import { appVersionLabel, runningUpdate } from "./app-update";

describe("設定の画面のバージョン（設計判断 200）", () => {
  const createdAt = new Date("2026-12-05T12:34:00Z");

  it("届いた更新で動いているときは、その更新を出した日時（日本時間）も添える", () => {
    expect(appVersionLabel("0.1.0", { isEnabled: true, isEmbeddedLaunch: false, createdAt })).toBe(
      "バージョン 0.1.0（2026/12/05 21:34 の更新）",
    );
  });

  it("ビルドに入っていた中身・開発中・Expo Go では、バージョンだけ", () => {
    expect(appVersionLabel("0.1.0", { isEnabled: true, isEmbeddedLaunch: true, createdAt })).toBe(
      "バージョン 0.1.0",
    );
    expect(
      appVersionLabel("0.1.0", { isEnabled: false, isEmbeddedLaunch: true, createdAt: null }),
    ).toBe("バージョン 0.1.0");
  });

  it("作った日時の分からない中身では、バージョンだけ（expo-updates をそのまま読む）", () => {
    expect(runningUpdate().createdAt).toBeNull();
    expect(appVersionLabel()).toMatch(/^バージョン \S+$/);
  });
});

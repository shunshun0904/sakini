const { findProblems } = require("./check-eas-env");

const complete = {
  EXPO_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
  EXPO_PUBLIC_WEB_URL: "https://sakini.example.jp",
  SAKINI_ANDROID_PACKAGE: "jp.example.sakini",
};

describe("EAS の環境にアプリに要る値があるかの確かめ（設計判断 200）", () => {
  it("要る値がそろっていれば、何も言わない", () => {
    expect(findProblems(complete)).toEqual([]);
    expect(findProblems(complete, { build: true })).toEqual([]);
  });

  it("アプリが読む公開の値が足りなければ、名前を挙げる（Secret にした値は入ってこない）", () => {
    expect(findProblems({ ...complete, EXPO_PUBLIC_SUPABASE_URL: undefined })).toEqual([
      "EXPO_PUBLIC_SUPABASE_URL がありません",
    ]);
    expect(findProblems({ ...complete, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "  " })).toEqual([
      "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY がありません",
    ]);
  });

  it("URL は https だけ（公開するアプリと同じ決まり）", () => {
    expect(findProblems({ ...complete, EXPO_PUBLIC_WEB_URL: "http://192.168.0.10:3000" })).toEqual([
      "EXPO_PUBLIC_WEB_URL は https の URL にしてください",
    ]);
    expect(findProblems({ ...complete, EXPO_PUBLIC_SUPABASE_URL: "project.supabase.co" })).toEqual([
      "EXPO_PUBLIC_SUPABASE_URL は https の URL にしてください",
    ]);
  });

  it("ビルドのときだけ、Android のパッケージ名も確かめる", () => {
    const withoutPackage = { ...complete, SAKINI_ANDROID_PACKAGE: undefined };
    expect(findProblems(withoutPackage)).toEqual([]);
    expect(findProblems(withoutPackage, { build: true })).toEqual([
      "SAKINI_ANDROID_PACKAGE がありません",
    ]);
    expect(
      findProblems({ ...complete, SAKINI_ANDROID_PACKAGE: "sakini" }, { build: true }),
    ).toEqual(["SAKINI_ANDROID_PACKAGE は jp.example.sakini のような形にしてください"]);
  });
});

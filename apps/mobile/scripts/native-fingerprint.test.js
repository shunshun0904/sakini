const {
  checkRecordable,
  compareVersions,
  describeChanges,
  judge,
} = require("./native-fingerprint");

/** 記録・今の指紋の形（端末の種類ごとに、全体の指紋と、もとになったものの指紋） */
function snapshot(version, android, ios = "ios-1", sources = { "expo@58.0.26": "a" }) {
  return {
    version,
    android: { hash: android, sources },
    ios: { hash: ios, sources: { "expo@58.0.26": "a" } },
  };
}

describe("ネイティブの部分の見張り（設計判断 200）", () => {
  it("version は数として比べる", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareVersions("0.1.0", "0.1.0")).toBe(0);
    expect(compareVersions("0.1", "0.1.0")).toBe(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBeLessThan(0);
  });

  it("CI：指紋と version が記録と同じときだけ通す", () => {
    const record = snapshot("0.1.0", "android-1");
    expect(judge(record, snapshot("0.1.0", "android-1"))).toEqual({ ok: true });
    expect(judge(null, snapshot("0.1.0", "android-1"))).toEqual({ ok: false, reason: "missing" });
  });

  it("CI：ネイティブの部分が変わったのに version が同じなら止める（前のビルドに合わない更新が届くため）", () => {
    const record = snapshot("0.1.0", "android-1");
    expect(judge(record, snapshot("0.1.0", "android-2"))).toEqual({
      ok: false,
      reason: "native-changed",
      changed: ["android"],
    });
    expect(judge(record, snapshot("0.1.0", "android-1", "ios-2"))).toMatchObject({
      reason: "native-changed",
      changed: ["ios"],
    });
  });

  it("CI：version を上げたのに記録を書き直していなければ止める", () => {
    const record = snapshot("0.1.0", "android-1");
    expect(judge(record, snapshot("0.2.0", "android-2"))).toMatchObject({ reason: "record-stale" });
    expect(judge(record, snapshot("0.2.0", "android-1"))).toMatchObject({ reason: "record-stale" });
  });

  it("記録の書き直し：ネイティブの部分が変わったら version を上げてから。version は下げない", () => {
    const record = snapshot("0.2.0", "android-1");
    expect(checkRecordable(null, snapshot("0.1.0", "android-1"))).toEqual({ ok: true });
    expect(checkRecordable(record, snapshot("0.2.0", "android-2"))).toEqual({
      ok: false,
      reason: "version-not-raised",
    });
    expect(checkRecordable(record, snapshot("0.3.0", "android-2"))).toEqual({ ok: true });
    expect(checkRecordable(record, snapshot("0.2.1", "android-1"))).toEqual({ ok: true });
    expect(checkRecordable(record, snapshot("0.1.0", "android-1"))).toEqual({
      ok: false,
      reason: "version-lowered",
    });
  });

  it("変わったもの（ネイティブのモジュールの版・設定など）を、端末の種類ごとに出す", () => {
    const record = snapshot("0.1.0", "android-1", "ios-1", {
      "expo-location@58.0.22": "x",
      expoConfig: "c1",
      "react-native-svg@15.16.0": "y",
    });
    const current = snapshot("0.1.0", "android-2", "ios-1", {
      "expo-camera@58.0.3": "z",
      "expo-location@58.0.22": "x",
      expoConfig: "c2",
    });
    expect(describeChanges(record, current)).toEqual([
      "android：増えた expo-camera@58.0.3",
      "android：変わった expoConfig",
      "android：なくなった react-native-svg@15.16.0",
    ]);
  });
});

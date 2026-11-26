import { describe, expect, it } from "vitest";
import {
  DISTANCE_BAND_LABELS,
  areaWithDistance,
  distanceBandFor,
  distanceBandLabel,
  distanceKmBetweenCells,
  isLocationRefreshDue,
  locationConsentPoints,
  locationConditionRequestSchema,
  locationUpdateRequestSchema,
  maxDistanceLabel,
  toLocationCell,
} from "../src";

// ワーカー（tests/test_location.py）と DB（supabase/tests/database/location.test.sql）と同じ値で確かめる
const TOKYO = { lat: 1784, lng: 5590 }; // 東京駅（35.681236, 139.767125）
const YOKOHAMA = { lat: 1773, lng: 5584 }; // 横浜駅
const KAMAKURA = { lat: 1765, lng: 5582 }; // 鎌倉駅
const OSAKA = { lat: 1735, lng: 5419 }; // 大阪駅

describe("位置情報のマス（設計判断 118）", () => {
  it("端末の位置を、約2km四方のマスの番号に丸める（正確な位置は残らない）", () => {
    expect(toLocationCell(35.681236, 139.767125)).toEqual(TOKYO);
    // 同じマスの中なら、どこにいても同じ番号になる
    expect(toLocationCell(35.68, 139.75)).toEqual(TOKYO);
    expect(toLocationCell(34.702485, 135.495951)).toEqual(OSAKA);
  });

  it("日本のまわりの外や、数でない値は受け付けない", () => {
    expect(toLocationCell(51.5074, -0.1278)).toBeNull(); // ロンドン
    expect(toLocationCell(19.99, 139)).toBeNull();
    expect(toLocationCell(35, 154)).toBeNull();
    expect(toLocationCell(Number.NaN, 139)).toBeNull();
    expect(toLocationCell(35, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("距離はマスの中心どうしで測る", () => {
    expect(distanceKmBetweenCells(TOKYO, TOKYO)).toBe(0);
    expect(distanceKmBetweenCells(TOKYO, YOKOHAMA)).toBeCloseTo(27.97229306, 6);
    expect(distanceKmBetweenCells(TOKYO, KAMAKURA)).toBeCloseTo(45.96953579, 6);
    expect(distanceKmBetweenCells(TOKYO, OSAKA)).toBeCloseTo(403.39218592, 6);
    expect(distanceKmBetweenCells(YOKOHAMA, TOKYO)).toBe(distanceKmBetweenCells(TOKYO, YOKOHAMA));
  });
});

describe("距離の目安と条件", () => {
  it("5段階に丸める（境目ちょうどは近い方）", () => {
    expect(distanceBandFor(0)).toBe("within_5km");
    expect(distanceBandFor(5)).toBe("within_5km");
    expect(distanceBandFor(5.01)).toBe("within_10km");
    expect(distanceBandFor(10)).toBe("within_10km");
    expect(distanceBandFor(27.97)).toBe("within_30km");
    expect(distanceBandFor(50)).toBe("within_50km");
    expect(distanceBandFor(50.01)).toBe("over_50km");
    expect(distanceBandFor(403)).toBe("over_50km");
  });

  it("目安の文言。知らない値や空なら出さない", () => {
    expect(distanceBandLabel("within_10km")).toBe("10km以内");
    expect(distanceBandLabel("over_50km")).toBe(DISTANCE_BAND_LABELS.over_50km);
    expect(distanceBandLabel(null)).toBeNull();
    expect(distanceBandLabel("within_1km")).toBeNull();
    expect(maxDistanceLabel(30)).toBe("30km以内");
    expect(maxDistanceLabel(null)).toBe("こだわらない");
  });

  it("お相手の住まいに、距離の目安を添える", () => {
    expect(areaWithDistance("東京都", "within_10km")).toBe("東京都・10km以内");
    expect(areaWithDistance("東京都", "over_50km", true)).toBe("東京都・あなたから50kmより遠い");
    expect(areaWithDistance("東京都", null)).toBe("東京都");
    expect(areaWithDistance(undefined, "within_5km")).toBe("5km以内");
    expect(areaWithDistance(undefined, null)).toBeUndefined();
  });

  it("使い始める前の説明は、Web とアプリで同じ5項目（許可の取り消し方の言い方だけ違う）", () => {
    const web = locationConsentPoints("web");
    const app = locationConsentPoints("app");
    expect(web.map((p) => p.title)).toEqual([
      "使い道",
      "取るもの",
      "お相手に見えるもの",
      "保存と更新",
      "やめ方",
    ]);
    expect(app.map((p) => p.title)).toEqual(web.map((p) => p.title));
    expect(web[1]?.body).toContain("正確な場所は送りません");
    expect(web[4]?.body).toContain("ブラウザの設定");
    expect(app[4]?.body).toContain("端末の設定");
    expect(app[3]?.body).toContain("アプリを閉じている間は取りません");
    expect(web[3]?.body).toContain("90日");
  });

  it("場所の更新は12時間ごと", () => {
    const now = new Date("2026-11-26T12:00:00Z");
    expect(isLocationRefreshDue(null, now)).toBe(true);
    expect(isLocationRefreshDue("2026-11-26T01:00:00Z", now)).toBe(false);
    expect(isLocationRefreshDue("2026-11-26T00:00:00Z", now)).toBe(true);
    expect(isLocationRefreshDue("こわれた値", now)).toBe(true);
  });
});

describe("位置情報の API の入力", () => {
  it("マスの番号だけを受け付ける。正確な緯度・経度が付いていたら受け付けない", () => {
    expect(locationUpdateRequestSchema.safeParse({ cell: TOKYO, agreed: true }).success).toBe(true);
    expect(locationUpdateRequestSchema.safeParse({ cell: TOKYO }).success).toBe(true);
    expect(
      locationUpdateRequestSchema.safeParse({ cell: TOKYO, latitude: 35.681236 }).success,
    ).toBe(false);
    expect(
      locationUpdateRequestSchema.safeParse({ cell: { ...TOKYO, latitude: 35.681236 } }).success,
    ).toBe(false);
    expect(
      locationUpdateRequestSchema.safeParse({ cell: { lat: 1784.06, lng: 5590 } }).success,
    ).toBe(false);
    expect(locationUpdateRequestSchema.safeParse({ cell: { lat: 999, lng: 5590 } }).success).toBe(
      false,
    );
    expect(locationUpdateRequestSchema.safeParse({ cell: TOKYO, agreed: false }).success).toBe(
      false,
    );
  });

  it("距離の条件は、選べる距離か、こだわらない（null）だけ", () => {
    for (const km of [10, 30, 50, 100, null]) {
      expect(locationConditionRequestSchema.safeParse({ maxDistanceKm: km }).success).toBe(true);
    }
    expect(locationConditionRequestSchema.safeParse({ maxDistanceKm: 20 }).success).toBe(false);
    expect(locationConditionRequestSchema.safeParse({}).success).toBe(false);
  });
});

/**
 * 位置情報（おおよその場所）と、お相手との距離の目安（設計判断 118。docs/location.md）。
 * Web・アプリ・サーバーで同じ決まりを使う（ワーカーの location.py、DB の location_distance_km と同じ式）。
 *
 * - 端末の位置は、送る前に端末の中で約2km四方のマス（緯度 0.02 度 × 経度 0.025 度）に丸め、
 *   マスの番号だけを送る。正確な座標は、サーバーに送らず、どこにも保存しない
 * - 距離は、マスの中心どうしで測る（大圏距離）。画面には5段階の目安だけを出す
 * - 目安は、毎晩の提案を作るときに一度だけ計算して、提案に残す（いつでも距離を問い合わせられる窓口は作らない。
 *   場所を少しずつ変えて問い合わせ、相手の位置を割り出す手口（三点測位）を防ぐ）
 */

/** マスの大きさ（度）。日本の緯度では、南北 約2.2km・東西 約2.0〜2.5km */
export const LOCATION_GRID = { latStep: 0.02, lngStep: 0.025 } as const;

/**
 * 受け付ける範囲。日本（南の沖ノ鳥島から北端まで、西の与那国島から東の南鳥島まで）をおおまかに囲む四角で、
 * 近くの国の一部も入る（打ち間違いや、ありえない値を止めるためのもの）
 */
export const JAPAN_BOUNDS = { minLat: 20, maxLat: 46, minLng: 122, maxLng: 154 } as const;

/** マスの番号の範囲（DB の user_locations の check と同じ） */
export const LOCATION_CELL_RANGE = {
  lat: { min: 1000, max: 2299 },
  lng: { min: 4880, max: 6159 },
} as const;

/** マスの番号（緯度・経度をマスの大きさで割って切り捨てた整数） */
export type LocationCell = { lat: number; lng: number };

function within(value: number, range: { min: number; max: number }): number {
  // 範囲の端で、割り算の誤差により1つ外へ出るのを戻す
  return Math.min(range.max, Math.max(range.min, value));
}

/**
 * 端末の位置（度）を、マスの番号に丸める。日本の外や、数でないときは null。
 * 正確な位置はこの関数の外へ出さない（呼んだ側は、戻り値だけを送る）
 */
export function toLocationCell(latitude: number, longitude: number): LocationCell | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const { minLat, maxLat, minLng, maxLng } = JAPAN_BOUNDS;
  if (latitude < minLat || latitude >= maxLat || longitude < minLng || longitude >= maxLng) {
    return null;
  }
  return {
    lat: within(Math.floor(latitude / LOCATION_GRID.latStep), LOCATION_CELL_RANGE.lat),
    lng: within(Math.floor(longitude / LOCATION_GRID.lngStep), LOCATION_CELL_RANGE.lng),
  };
}

/** マスの中心（度） */
export function cellCenter(cell: LocationCell): { latitude: number; longitude: number } {
  return {
    latitude: (cell.lat + 0.5) * LOCATION_GRID.latStep,
    longitude: (cell.lng + 0.5) * LOCATION_GRID.lngStep,
  };
}

const EARTH_RADIUS_KM = 6371;
const RADIANS_PER_DEGREE = Math.PI / 180;

/** 2つのマスの中心どうしの大圏距離（km。ハバーサインの式） */
export function distanceKmBetweenCells(a: LocationCell, b: LocationCell): number {
  const p = cellCenter(a);
  const q = cellCenter(b);
  const dLat = (q.latitude - p.latitude) * RADIANS_PER_DEGREE;
  const dLng = (q.longitude - p.longitude) * RADIANS_PER_DEGREE;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(p.latitude * RADIANS_PER_DEGREE) *
      Math.cos(q.latitude * RADIANS_PER_DEGREE) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** お相手との距離の目安（5段階。DB の distance_band と同じ値） */
export const DISTANCE_BANDS = [
  "within_5km",
  "within_10km",
  "within_30km",
  "within_50km",
  "over_50km",
] as const;
export type DistanceBand = (typeof DISTANCE_BANDS)[number];

export const DISTANCE_BAND_LABELS: Record<DistanceBand, string> = {
  within_5km: "5km以内",
  within_10km: "10km以内",
  within_30km: "30km以内",
  within_50km: "50km以内",
  over_50km: "50kmより遠い",
};

/** 距離（km）を目安に丸める（DB の distance_band_of と同じ境目。境目ちょうどは近い方） */
export function distanceBandFor(km: number): DistanceBand {
  if (km <= 5) return "within_5km";
  if (km <= 10) return "within_10km";
  if (km <= 30) return "within_30km";
  if (km <= 50) return "within_50km";
  return "over_50km";
}

/** 目安の表示（DB から来た値が知らないものなら出さない） */
export function distanceBandLabel(band: string | null | undefined): string | null {
  return band && band in DISTANCE_BAND_LABELS ? DISTANCE_BAND_LABELS[band as DistanceBand] : null;
}

/**
 * お相手の住まい（都道府県）に、距離の目安を添える（例：「東京都・10km以内」）。目安がなければ都道府県だけ。
 * fromYou なら「あなたから10km以内」と書く（お相手の詳細の画面）
 */
export function areaWithDistance(
  area: string | null | undefined,
  band: string | null | undefined,
  fromYou = false,
): string | undefined {
  const distance = distanceBandLabel(band);
  const parts = [area, distance && fromYou ? `あなたから${distance}` : distance].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join("・") : undefined;
}

/**
 * 「○km以内」の希望に選べる距離（km）。選ばなければ、こだわらない。
 * この中のお相手を優先するだけで、遠いお相手を候補から外すことはしない（設計判断 146）
 */
export const MAX_DISTANCE_OPTIONS = [10, 30, 50, 100] as const;
export type MaxDistanceKm = (typeof MAX_DISTANCE_OPTIONS)[number];

/** 位置情報の設定の文言（Web とアプリで同じ。設計判断 118・146） */
export const LOCATION_DISTANCE_TEXT = {
  intro:
    "使うと、近いお相手を優先する「○km以内」の希望を選べるようになり、AIマッチングの提案にお相手との距離の目安が出ます。",
  legend: "お相手との距離の希望",
  help: "位置情報を使っているお相手のうち、この距離の中の人を優先して紹介します。遠いお相手を外すことはしません。",
} as const;

export function maxDistanceLabel(km: number | null): string {
  return km === null ? "こだわらない" : `${km}km以内`;
}

/**
 * 位置情報を使い始める前の説明（Web とアプリで同じ。設計判断 118）。何に使い、何を取り、誰に何が見え、
 * いつ更新して消え、どうやめるか。platform で、開く場所と許可の取り消し方の言い方だけを変える
 */
export function locationConsentPoints(platform: "web" | "app"): { title: string; body: string }[] {
  const bands = DISTANCE_BANDS.map((band) => DISTANCE_BAND_LABELS[band]).join("・");
  const opened = platform === "web" ? "このサイトを開いたとき" : "このアプリを開いたとき";
  const closed = platform === "app" ? "（アプリを閉じている間は取りません）" : "";
  const settings = platform === "web" ? "ブラウザ" : "端末";
  return [
    {
      title: "使い道",
      body: `近いお相手を優先する「○km以内」の希望と、AIマッチングの提案に出る、お相手との距離の目安（${bands}）に使います。`,
    },
    {
      title: "取るもの",
      body: "この端末のおおよその場所です。送る前に約2km四方のマスに丸めるので、正確な場所は送りません。",
    },
    {
      title: "お相手に見えるもの",
      body: "距離の目安だけです（お互いが位置情報を使っているときだけ）。あなたの場所そのものは、お相手に見せません。",
    },
    {
      title: "保存と更新",
      body: `最新の1か所だけを保存します。${opened}、12時間に1回まで新しくします${closed}。最後の更新から${LOCATION_RETENTION_DAYS}日たつと消します。`,
    },
    {
      title: "やめ方",
      body: `この設定からいつでもやめられます。やめると、保存した場所と、これまでの提案に出していた距離の目安をすぐに消します。${settings}の設定で位置情報の許可を取り消すこともできます。`,
    },
  ];
}

/** 場所を更新する間隔（時間）。アプリや画面を開いたとき、これより古ければ更新する */
export const LOCATION_REFRESH_HOURS = 12;

/** 最後に更新してから、この日数がたった場所は使わずに消す（DB の purge_stale_locations と同じ） */
export const LOCATION_RETENTION_DAYS = 90;

/** 場所を更新する頃か（一度も送っていなければ true） */
export function isLocationRefreshDue(updatedAt: string | null, now: Date = new Date()): boolean {
  if (!updatedAt) return true;
  const last = Date.parse(updatedAt);
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= LOCATION_REFRESH_HOURS * 60 * 60 * 1000;
}

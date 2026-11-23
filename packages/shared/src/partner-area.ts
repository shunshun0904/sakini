import { PREFECTURE_CODES, prefectureName, type PrefectureCode } from "./constants/prefectures";

/**
 * お相手の居住地を選びやすくするためのデータ（Web と Expo で共通）。
 * 全国が提供エリアなので、住んでいる都道府県から「となり」「同じ地方」へまとめて広げられるようにする。
 */

/** 地方区分（8地方区分） */
export const PREFECTURE_REGIONS: readonly {
  id: string;
  name: string;
  codes: readonly PrefectureCode[];
}[] = [
  { id: "hokkaido", name: "北海道", codes: ["01"] },
  { id: "tohoku", name: "東北", codes: ["02", "03", "04", "05", "06", "07"] },
  { id: "kanto", name: "関東", codes: ["08", "09", "10", "11", "12", "13", "14"] },
  { id: "chubu", name: "中部", codes: ["15", "16", "17", "18", "19", "20", "21", "22", "23"] },
  { id: "kinki", name: "近畿", codes: ["24", "25", "26", "27", "28", "29", "30"] },
  { id: "chugoku", name: "中国", codes: ["31", "32", "33", "34", "35"] },
  { id: "shikoku", name: "四国", codes: ["36", "37", "38", "39"] },
  { id: "kyushu", name: "九州・沖縄", codes: ["40", "41", "42", "43", "44", "45", "46", "47"] },
];

/** 陸で県境が接する都道府県の組（岡山県と香川県は井島で接する） */
// prettier-ignore
const LAND_BORDERS: readonly (readonly [PrefectureCode, PrefectureCode])[] = [
  ["02", "03"], ["02", "05"],
  ["03", "04"], ["03", "05"],
  ["04", "05"], ["04", "06"], ["04", "07"],
  ["05", "06"],
  ["06", "07"], ["06", "15"],
  ["07", "08"], ["07", "09"], ["07", "10"], ["07", "15"],
  ["08", "09"], ["08", "11"], ["08", "12"],
  ["09", "10"], ["09", "11"],
  ["10", "11"], ["10", "15"], ["10", "20"],
  ["11", "12"], ["11", "13"], ["11", "19"], ["11", "20"],
  ["12", "13"],
  ["13", "14"], ["13", "19"],
  ["14", "19"], ["14", "22"],
  ["15", "16"], ["15", "20"],
  ["16", "17"], ["16", "20"], ["16", "21"],
  ["17", "18"], ["17", "21"],
  ["18", "21"], ["18", "25"], ["18", "26"],
  ["19", "20"], ["19", "22"],
  ["20", "21"], ["20", "22"], ["20", "23"],
  ["21", "23"], ["21", "24"], ["21", "25"],
  ["22", "23"],
  ["23", "24"],
  ["24", "25"], ["24", "26"], ["24", "29"], ["24", "30"],
  ["25", "26"],
  ["26", "27"], ["26", "28"], ["26", "29"],
  ["27", "28"], ["27", "29"], ["27", "30"],
  ["28", "31"], ["28", "33"],
  ["29", "30"],
  ["31", "32"], ["31", "33"], ["31", "34"],
  ["32", "34"], ["32", "35"],
  ["33", "34"], ["33", "37"],
  ["34", "35"],
  ["36", "37"], ["36", "38"], ["36", "39"],
  ["37", "38"],
  ["38", "39"],
  ["40", "41"], ["40", "43"], ["40", "44"],
  ["41", "42"],
  ["43", "44"], ["43", "45"], ["43", "46"],
  ["44", "45"],
  ["45", "46"],
];

/**
 * 橋やトンネルでつながる都道府県の組。青函トンネル（北海道・青森）、東京湾アクアライン（千葉・神奈川）、
 * 本州四国連絡橋の3ルート（兵庫・徳島／岡山・香川／広島・愛媛）、関門橋・関門トンネル（山口・福岡）
 */
const FIXED_LINKS: readonly (readonly [PrefectureCode, PrefectureCode])[] = [
  ["01", "02"],
  ["12", "14"],
  ["28", "36"],
  ["33", "37"],
  ["34", "38"],
  ["35", "40"],
];

const NEIGHBORS: ReadonlyMap<string, readonly PrefectureCode[]> = (() => {
  const map = new Map<string, Set<PrefectureCode>>(PREFECTURE_CODES.map((c) => [c, new Set()]));
  for (const [a, b] of [...LAND_BORDERS, ...FIXED_LINKS]) {
    map.get(a)?.add(b);
    map.get(b)?.add(a);
  }
  return new Map([...map].map(([code, set]) => [code, [...set].sort()]));
})();

/** となりの都道府県（陸で接する県と、橋やトンネルでつながる県）。不明なコードは空 */
export function neighborPrefectures(code: string | null | undefined): readonly PrefectureCode[] {
  return (code && NEIGHBORS.get(code)) || [];
}

/** 都道府県が属する地方 */
export function regionOf(code: string | null | undefined) {
  return PREFECTURE_REGIONS.find((r) => (r.codes as readonly string[]).includes(code ?? ""));
}

/** まとめて選ぶ範囲 */
export type PartnerAreaPreset = "home" | "nearby" | "region" | "all";

/**
 * まとめて選ぶ範囲の都道府県（提供エリアの中だけ、コード順）。
 * 住んでいる都道府県が分からなければ「全国（提供エリアすべて）」のほかは空。
 */
export function partnerAreaFor(
  preset: PartnerAreaPreset,
  home: string | null | undefined,
  serviceArea: readonly string[],
): string[] {
  const inArea = new Set(serviceArea);
  let codes: readonly string[];
  if (preset === "all") codes = PREFECTURE_CODES;
  else if (!home || !inArea.has(home)) codes = [];
  else if (preset === "home") codes = [home];
  else if (preset === "nearby") codes = [home, ...neighborPrefectures(home)];
  else codes = regionOf(home)?.codes ?? [home];
  return [...new Set(codes)].filter((c) => inArea.has(c)).sort();
}

/** 今の選択が、まとめて選ぶ範囲のどれと同じか（どれとも違えば null） */
export function matchingPartnerAreaPreset(
  selected: readonly string[],
  home: string | null | undefined,
  serviceArea: readonly string[],
): PartnerAreaPreset | null {
  const current = [...new Set(selected)].sort().join(",");
  if (current === "") return null;
  // 狭い順に調べる（となりがない県では「住んでいる都道府県」と「となりまで」が同じになるため）
  for (const preset of ["home", "nearby", "region", "all"] as const) {
    if (partnerAreaFor(preset, home, serviceArea).join(",") === current) return preset;
  }
  return null;
}

/** 「東京都・神奈川県」や「全国」のような短い説明（多いときは「ほか◯件」にまとめる） */
export function describePrefectures(codes: readonly string[], max = 6): string {
  const unique = [...new Set(codes)].sort();
  if (PREFECTURE_CODES.every((c) => unique.includes(c))) return "全国";
  const names = unique.map((c) => prefectureName(c)).filter((n): n is string => Boolean(n));
  return names.length <= max
    ? names.join("・")
    : `${names.slice(0, max).join("・")} ほか${names.length - max}件`;
}

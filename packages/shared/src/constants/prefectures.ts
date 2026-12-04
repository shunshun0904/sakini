/**
 * 都道府県（JIS X 0401 の都道府県コード）。DB の profiles.prefecture には2桁のコードを保存する。
 */
export const PREFECTURES = [
  { code: "01", name: "北海道" },
  { code: "02", name: "青森県" },
  { code: "03", name: "岩手県" },
  { code: "04", name: "宮城県" },
  { code: "05", name: "秋田県" },
  { code: "06", name: "山形県" },
  { code: "07", name: "福島県" },
  { code: "08", name: "茨城県" },
  { code: "09", name: "栃木県" },
  { code: "10", name: "群馬県" },
  { code: "11", name: "埼玉県" },
  { code: "12", name: "千葉県" },
  { code: "13", name: "東京都" },
  { code: "14", name: "神奈川県" },
  { code: "15", name: "新潟県" },
  { code: "16", name: "富山県" },
  { code: "17", name: "石川県" },
  { code: "18", name: "福井県" },
  { code: "19", name: "山梨県" },
  { code: "20", name: "長野県" },
  { code: "21", name: "岐阜県" },
  { code: "22", name: "静岡県" },
  { code: "23", name: "愛知県" },
  { code: "24", name: "三重県" },
  { code: "25", name: "滋賀県" },
  { code: "26", name: "京都府" },
  { code: "27", name: "大阪府" },
  { code: "28", name: "兵庫県" },
  { code: "29", name: "奈良県" },
  { code: "30", name: "和歌山県" },
  { code: "31", name: "鳥取県" },
  { code: "32", name: "島根県" },
  { code: "33", name: "岡山県" },
  { code: "34", name: "広島県" },
  { code: "35", name: "山口県" },
  { code: "36", name: "徳島県" },
  { code: "37", name: "香川県" },
  { code: "38", name: "愛媛県" },
  { code: "39", name: "高知県" },
  { code: "40", name: "福岡県" },
  { code: "41", name: "佐賀県" },
  { code: "42", name: "長崎県" },
  { code: "43", name: "熊本県" },
  { code: "44", name: "大分県" },
  { code: "45", name: "宮崎県" },
  { code: "46", name: "鹿児島県" },
  { code: "47", name: "沖縄県" },
] as const;

export type PrefectureCode = (typeof PREFECTURES)[number]["code"];

export const PREFECTURE_CODES: readonly PrefectureCode[] = PREFECTURES.map((p) => p.code);

const NAME_BY_CODE: ReadonlyMap<string, string> = new Map(PREFECTURES.map((p) => [p.code, p.name]));

export function isPrefectureCode(value: unknown): value is PrefectureCode {
  return typeof value === "string" && NAME_BY_CODE.has(value);
}

/** 都道府県コードから名前を返す。不明なコードは undefined */
export function prefectureName(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  return NAME_BY_CODE.get(code);
}

/**
 * 提供エリアの初期値（全国）。実際の提供エリアは service_settings の
 * service_area_prefectures が正で、これは表示のフォールバックに使う。
 */
export const DEFAULT_SERVICE_AREA: readonly PrefectureCode[] = PREFECTURE_CODES;

/** 47都道府県がすべて入っていれば全国 */
export function isNationwide(codes: readonly string[]): boolean {
  const set = new Set(codes);
  return PREFECTURES.every((p) => set.has(p.code));
}

/**
 * お住まいの都道府県の画面の説明（Web とアプリで共通）。
 * 海外にお住まいの方は対象外（居住地は都道府県から選ぶだけ）なので、全国のときは日本国内が対象だと書く
 * （設計判断 184。規約は変えない）
 */
export function serviceAreaLead(codes: readonly string[]): string {
  if (isNationwide(codes)) {
    return "日本国内にお住まいの方なら、全国どこでもご利用いただけます。お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。";
  }
  return `現在の提供エリアは${formatServiceArea(codes)}です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。`;
}

/** 提供エリアを「全国」や「東京都・神奈川県」のような表示用の文字列にする */
export function formatServiceArea(codes: readonly string[]): string {
  if (isNationwide(codes)) return "全国";
  return codes
    .map((code) => prefectureName(code))
    .filter((name): name is string => Boolean(name))
    .join("・");
}

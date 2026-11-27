/**
 * 広告の効果測定（Notion #12。設計判断 129）：広告などのリンクに付いた utm（来た元・媒体・キャンペーン）を読み、
 * 登録（初めて規約に同意したとき）に結び付けて残す。Web・アプリ・サーバーで共通。
 *
 * - Web：utm 付きのリンクで来ると、サーバー（proxy）が Cookie に30日しまう（最後に来た広告で上書きする）。
 *   登録の同意のときにサーバーが読み、記録して消す
 * - アプリ：Google Play がアプリに渡す参照元（install referrer。utm_source=…&utm_medium=… の形）を、登録の同意のときに送る
 * - 値は、英数字と「. _ -」の64文字までだけを使う（キャンペーンの名前に個人のことを書かせないため。形が違えば使わない）
 *
 * React Native でも使うので、URLSearchParams に頼らず、問い合わせの文字列を自分で分ける
 */

/** 広告から来たことを覚えておく Cookie（Web） */
export const ATTRIBUTION_COOKIE = "sakini_attribution";

/** 広告から来たことを覚えておく日数（この間に登録すれば、その広告の登録として数える。オーナーの判断） */
export const ATTRIBUTION_WINDOW_DAYS = 30;

/** 登録した場所（DB の signup_attributions.platform と同じ） */
export const ATTRIBUTION_PLATFORMS = ["web", "app"] as const;
export type AttributionPlatform = (typeof ATTRIBUTION_PLATFORMS)[number];

/** 来た元・媒体・キャンペーンの値の形（DB の check と同じ） */
export const ATTRIBUTION_VALUE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export type Attribution = {
  /** 来た元（utm_source。例：google・x・instagram） */
  source: string;
  /** 媒体（utm_medium。例：cpc・social） */
  medium: string | null;
  /** キャンペーン（utm_campaign） */
  campaign: string | null;
};

/** Cookie にしまった来た元（来た時刻つき） */
export type StoredAttribution = Attribution & {
  /** 広告などのリンクから来た時刻（ミリ秒） */
  landedAt: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** 時計のずれとして許す、来た時刻の先走り */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function decodePart(part: string): string | null {
  try {
    return decodeURIComponent(part.replace(/\+/g, " "));
  } catch {
    return null;
  }
}

/** 問い合わせの文字列（「?」はあってもなくてもよい）を名前と値に分ける。同じ名前は最初のものを使う */
function parseQuery(query: string): Map<string, string> {
  const params = new Map<string, string>();
  const body = query.startsWith("?") ? query.slice(1) : query;
  for (const pair of body.split("&")) {
    if (!pair) continue;
    const index = pair.indexOf("=");
    const name = decodePart(index === -1 ? pair : pair.slice(0, index));
    const value = decodePart(index === -1 ? "" : pair.slice(index + 1));
    if (name === null || value === null || params.has(name)) continue;
    params.set(name, value);
  }
  return params;
}

/** 決まった形の値だけを使う（形が違えば null） */
export function attributionValueOf(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return ATTRIBUTION_VALUE_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * utm を読む（Web の URL の「?」より後ろ、またはアプリの install referrer の文字列）。
 * utm_source が決まった形でなければ、来た元が分からないので null。媒体とキャンペーンは、形が違えば null にする
 */
export function attributionFromQuery(query: string): Attribution | null {
  const params = parseQuery(query);
  const source = attributionValueOf(params.get("utm_source"));
  if (!source) return null;
  return {
    source,
    medium: attributionValueOf(params.get("utm_medium")),
    campaign: attributionValueOf(params.get("utm_campaign")),
  };
}

/** Cookie にしまう形（来た時刻は秒） */
export function encodeAttributionCookie(attribution: Attribution, landedAt: number): string {
  return JSON.stringify({
    s: attribution.source,
    m: attribution.medium,
    c: attribution.campaign,
    t: Math.floor(landedAt / 1000),
  });
}

function optionalValue(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? (attributionValueOf(value) ?? undefined) : undefined;
}

/**
 * Cookie から読む。形が違うもの、来てから30日を過ぎたもの、先の時刻のものは使わない（null）
 */
export function decodeAttributionCookie(
  value: string | null | undefined,
  now: number,
): StoredAttribution | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { s, m, c, t } = parsed as Record<string, unknown>;
  const source = typeof s === "string" ? attributionValueOf(s) : null;
  const medium = optionalValue(m);
  const campaign = optionalValue(c);
  if (!source || medium === undefined || campaign === undefined) return null;
  if (typeof t !== "number" || !Number.isInteger(t)) return null;
  const landedAt = t * 1000;
  if (!isWithinAttributionWindow(landedAt, now)) return null;
  return { source, medium, campaign, landedAt };
}

/** 来た時刻が、覚えておく期間（30日）の中か */
export function isWithinAttributionWindow(landedAt: number, now: number): boolean {
  return landedAt <= now + CLOCK_SKEW_MS && now - landedAt <= ATTRIBUTION_WINDOW_DAYS * DAY_MS;
}

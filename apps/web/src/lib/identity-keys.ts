import "server-only";
import { createHmac } from "node:crypto";
import { signalSecret } from "./account-signals";

/**
 * 同じ人の二重登録を見つけるための、氏名と生年月日の符号（設計判断 188）。
 * 年齢確認で書類のとおりに入れてもらった姓・名の表記の揺れをならし、生年月日と合わせて鍵付きのハッシュ
 * （HMAC-SHA256）にする。符号から氏名は分からない（同じ氏名と生年月日どうしが、同じ符号になることだけが分かる）。
 * 鍵は端末と通信元の記録（設計判断 100）と同じ ACCOUNT_SIGNAL_SECRET。頭に用途の印（name:v1）を付けて、
 * 端末と通信元の符号とは重ならないようにする。鍵を作り直すと、それまでの符号と照らし合わせられなくなるので、
 * 漏れたとき以外は作り直さない（docs/incident-response.md）
 */

/**
 * 名前によく使う旧字体・異体字を、ふだんの字にそろえる（左の字を右の字に）。
 * 書類は旧字体でも、入力では新字体を選ぶ人が多いので、どちらで入れても同じ符号にする
 */
const NAME_VARIANT_PAIRS =
  "髙高 﨑崎 嵜崎 邊辺 邉辺 濵浜 濱浜 澤沢 齋斎 齊斉 國国 廣広 櫻桜 眞真 嶋島 嶌島 冨富 德徳 惠恵 榮栄 " +
  "實実 壽寿 藏蔵 淺浅 瀨瀬 增増 黑黒 曾曽 槇槙 舘館 峯峰 龍竜 檜桧 萬万 與与 豐豊 圓円 會会 條条 學学 " +
  "來来 禮礼 亞亜 彌弥 寬寛 逹達 顯顕 聰聡 經経 繼継 將将 晉晋 穗穂 淵渕 邨村 莊荘 舩船 鐵鉄 槗橋 𠮷吉";

const NAME_VARIANTS = new Map(
  NAME_VARIANT_PAIRS.split(" ").map((pair) => {
    const [from = "", to = ""] = Array.from(pair);
    return [from, to] as const;
  }),
);

/** 文字（\p{L}）と、文字に付く記号（濁点など。\p{M}）だけを残す */
const NAME_CHAR = /^[\p{L}\p{M}]$/u;

/**
 * 氏名の表記の揺れをならす。
 * - 全角と半角（ＡＢＣ・ｱｲｳ）、互換の漢字（神 など）をそろえる（NFKC）
 * - アクセント記号（é → e）と、異体字セレクタ（同じ字の細かな形の指定）を外す
 * - 大文字と小文字、ひらがなとカタカナ（ヶ・ヵ は ケ・カ）、「々」（佐々木 → 佐佐木）、名前によく使う旧字体をそろえる
 * - 空白・中黒・ハイフン・アポストロフィ・ピリオド・「＝」などの区切りは外す（入れ方の違いで符号を変えない）
 */
export function normalizePersonName(value: string): string {
  const folded = value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFKC")
    .replace(/[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/ヵ/g, "カ")
    .replace(/ヶ/g, "ケ");
  const chars: string[] = [];
  for (const char of folded) {
    if (!NAME_CHAR.test(char)) continue;
    if (char === "々") {
      const previous = chars.at(-1);
      if (previous) chars.push(previous);
      continue;
    }
    chars.push(NAME_VARIANTS.get(char) ?? char);
  }
  return chars.join("");
}

function nameKey(birthDate: string, name: string, secret: string): string {
  return createHmac("sha256", secret).update(`name:v1\n${birthDate}\n${name}`).digest("hex");
}

/**
 * 氏名と生年月日の符号（16進の64文字）。姓・名の順と、名・姓の順の2つ（名がないときなど、同じなら1つ）。
 * 書類によって姓と名の順が違う（外国の書類は名・姓のことがある）ので、どちらの順でも重なるようにする。
 * 姓と名の境目は入れない（姓の欄にまとめて入れた人とも重なるように）。ならした氏名が空なら作らない
 */
export function identityNameKeys(
  person: { familyName: string; givenName?: string | null; birthDate: string },
  secret: string,
): string[] {
  const family = normalizePersonName(person.familyName);
  const given = normalizePersonName(person.givenName ?? "");
  if (!family && !given) return [];
  return [...new Set([family + given, given + family])].map((name) =>
    nameKey(person.birthDate, name, secret),
  );
}

/** 符号を作る鍵。本番で ACCOUNT_SIGNAL_SECRET がなければ null（符号を作らず、照らし合わせない） */
export function identityKeySecret(): string | null {
  return signalSecret({
    ACCOUNT_SIGNAL_SECRET: process.env.ACCOUNT_SIGNAL_SECRET,
    APP_ENV: process.env.APP_ENV,
  });
}

/** 審査の画面に出す「同じ人の可能性」の相手（設計判断 188） */
export type NameMatch = {
  userId: string;
  /** registered：登録済み、unavailable：利用停止の人（退会後も含む）、pending：審査待ちの別の申請 */
  kind: "registered" | "unavailable" | "pending";
};

const MATCH_ORDER: Record<NameMatch["kind"], number> = {
  unavailable: 0,
  registered: 1,
  pending: 2,
};

/**
 * 申請ごとの「同じ人の可能性」をまとめる。DB に残した符号との一致（承認済みの人・利用停止の人）に、
 * 画面に並ぶ審査待ちどうしの一致を足す（審査待ちの符号は残さないので、ここで比べる）。
 * 同じ人は1回だけ、利用停止の人を先に並べる
 */
export function collectNameMatches(
  pending: readonly { verificationId: string; userId: string; keys: readonly string[] }[],
  stored: readonly { verification_id: string; matched_user_id: string; matched_status: string }[],
): Map<string, NameMatch[]> {
  const result = new Map<string, NameMatch[]>();
  const add = (verificationId: string, match: NameMatch) => {
    const list = result.get(verificationId) ?? [];
    const existing = list.find((m) => m.userId === match.userId);
    if (!existing) list.push({ ...match });
    else if (MATCH_ORDER[match.kind] < MATCH_ORDER[existing.kind]) existing.kind = match.kind;
    result.set(verificationId, list);
  };
  for (const row of stored) {
    add(row.verification_id, {
      userId: row.matched_user_id,
      kind: row.matched_status === "unavailable" ? "unavailable" : "registered",
    });
  }
  const byKey = new Map<string, { verificationId: string; userId: string }[]>();
  for (const entry of pending) {
    for (const key of new Set(entry.keys)) byKey.set(key, [...(byKey.get(key) ?? []), entry]);
  }
  for (const group of byKey.values()) {
    for (const a of group) {
      for (const b of group) {
        if (a.userId !== b.userId) add(a.verificationId, { userId: b.userId, kind: "pending" });
      }
    }
  }
  for (const list of result.values())
    list.sort((x, y) => MATCH_ORDER[x.kind] - MATCH_ORDER[y.kind]);
  return result;
}

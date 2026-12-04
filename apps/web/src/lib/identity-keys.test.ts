import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { collectNameMatches, identityNameKeys, normalizePersonName } =
  await import("./identity-keys");
const { signalHash } = await import("./account-signals");

const secret = "k".repeat(32);

describe("氏名の表記の揺れをならす（設計判断 188）", () => {
  it("全角と半角、大文字と小文字、区切りの記号をそろえる", () => {
    expect(normalizePersonName("ＹＡＭＡＤＡ")).toBe("yamada");
    expect(normalizePersonName("Mary-Jane O'Neil")).toBe("maryjaneoneil");
    expect(normalizePersonName("ｼﾞｮﾝ・ｽﾐｽ")).toBe("ジョンスミス");
    expect(normalizePersonName("ジョン＝スミス")).toBe("ジョンスミス");
    expect(normalizePersonName("  山田　 ")).toBe("山田");
  });

  it("アクセント記号を外す（濁点・半濁点は残す）", () => {
    expect(normalizePersonName("José Müller")).toBe("josemuller");
    expect(normalizePersonName("Strauß")).toBe("strauss");
    expect(normalizePersonName("ガブリエル・パブロ")).toBe("ガブリエルパブロ");
  });

  it("ひらがなとカタカナ、ヶ・ヵ、々をそろえる", () => {
    expect(normalizePersonName("やまだ")).toBe(normalizePersonName("ヤマダ"));
    expect(normalizePersonName("三ヶ島")).toBe(normalizePersonName("三ケ島"));
    expect(normalizePersonName("佐々木")).toBe("佐佐木");
    expect(normalizePersonName("一の瀬")).toBe(normalizePersonName("一ノ瀬"));
  });

  it("名前によく使う旧字体・異体字と、互換の漢字をふだんの字にそろえる", () => {
    expect(normalizePersonName("髙橋")).toBe("高橋");
    expect(normalizePersonName("髙槗")).toBe("高橋");
    expect(normalizePersonName("山﨑")).toBe("山崎");
    expect(normalizePersonName("渡邊")).toBe("渡辺");
    expect(normalizePersonName("渡邉")).toBe("渡辺");
    expect(normalizePersonName("齋藤")).toBe("斎藤");
    expect(normalizePersonName("𠮷田")).toBe("吉田");
    // 互換の漢字（U+FA19）は NFKC で 神（U+795E）になる
    expect(normalizePersonName("神田")).toBe("神田");
    // 異体字セレクタ（葛󠄀 の形の指定）は外す
    expect(normalizePersonName("葛\u{E0100}西")).toBe("葛西");
    // 斎藤と斉藤は別の名字として分ける
    expect(normalizePersonName("斎藤")).not.toBe(normalizePersonName("斉藤"));
  });
});

describe("氏名と生年月日の符号（設計判断 188）", () => {
  const birthDate = "1995-05-05";

  it("姓・名と名・姓の2つの順で作る（同じなら1つ）", () => {
    const keys = identityNameKeys({ familyName: "山田", givenName: "太郎", birthDate }, secret);
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
    // 名・姓の順で入れても重なる
    const swapped = identityNameKeys({ familyName: "太郎", givenName: "山田", birthDate }, secret);
    expect(new Set([...keys, ...swapped]).size).toBe(2);
    // 名がない人（書類に名がない）は1つ
    expect(identityNameKeys({ familyName: "SUKARNO", birthDate }, secret)).toHaveLength(1);
    expect(identityNameKeys({ familyName: "SUKARNO", givenName: "", birthDate }, secret)).toEqual(
      identityNameKeys({ familyName: "Sukarno", givenName: null, birthDate }, secret),
    );
  });

  it("表記の揺れや姓と名の欄の分け方が違っても重なる", () => {
    const keys = identityNameKeys({ familyName: "YAMADA", givenName: "TARO", birthDate }, secret);
    const typed = identityNameKeys({ familyName: "Yamada Taro", givenName: "", birthDate }, secret);
    expect(keys).toContain(typed[0]);
    const old = identityNameKeys({ familyName: "髙橋", givenName: "眞一", birthDate }, secret);
    const plain = identityNameKeys({ familyName: "高橋", givenName: "真一", birthDate }, secret);
    expect(old).toEqual(plain);
  });

  it("生年月日・鍵が違えば別の符号。氏名や生年月日は符号に出ない", () => {
    const keys = identityNameKeys({ familyName: "YAMADA", givenName: "TARO", birthDate }, secret);
    const otherDay = identityNameKeys(
      { familyName: "YAMADA", givenName: "TARO", birthDate: "1995-05-06" },
      secret,
    );
    expect(keys.some((k) => otherDay.includes(k))).toBe(false);
    const otherSecret = identityNameKeys(
      { familyName: "YAMADA", givenName: "TARO", birthDate },
      "z".repeat(32),
    );
    expect(keys.some((k) => otherSecret.includes(k))).toBe(false);
    expect(keys.join("")).not.toMatch(/yamada|1995/i);
  });

  it("端末と通信元の符号（設計判断 100）とは重ならない", () => {
    const keys = identityNameKeys({ familyName: "yamada", birthDate }, secret);
    expect(keys).not.toContain(signalHash("device", `${birthDate}\nyamada`, secret));
    expect(keys).not.toContain(signalHash("ip", "yamada", secret));
  });

  it("文字が残らない入力では作らない", () => {
    expect(identityNameKeys({ familyName: "・-・", givenName: " ", birthDate }, secret)).toEqual(
      [],
    );
  });
});

describe("同じ人の可能性をまとめる（設計判断 188）", () => {
  it("DB の一致に、画面の審査待ちどうしの一致を足す（同じ人は1回、利用停止を先に）", () => {
    const matches = collectNameMatches(
      [
        { verificationId: "v1", userId: "u1", keys: ["k1", "k2"] },
        { verificationId: "v2", userId: "u2", keys: ["k2"] },
        { verificationId: "v3", userId: "u3", keys: ["k3"] },
        // 同じ人の2つ目の申請は出さない（同じ人どうしは比べない）
        { verificationId: "v4", userId: "u1", keys: ["k1"] },
      ],
      [
        { verification_id: "v1", matched_user_id: "old", matched_status: "registered" },
        { verification_id: "v1", matched_user_id: "banned", matched_status: "unavailable" },
        { verification_id: "v2", matched_user_id: "u1", matched_status: "registered" },
      ],
    );
    expect(matches.get("v1")).toEqual([
      { userId: "banned", kind: "unavailable" },
      { userId: "old", kind: "registered" },
      { userId: "u2", kind: "pending" },
    ]);
    // 承認済みとしても審査待ちとしても一致した人は、承認済みとして1回だけ出す
    expect(matches.get("v2")).toEqual([{ userId: "u1", kind: "registered" }]);
    expect(matches.get("v3")).toBeUndefined();
    expect(matches.get("v4")).toBeUndefined();
  });
});

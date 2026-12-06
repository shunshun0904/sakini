import { describe, expect, it } from "vitest";
import {
  ACQUAINTANCE_KEY_VERSION,
  ACQUAINTANCE_MAX,
  ACQUAINTANCE_TEXT,
  acquaintanceNameIsGeneric,
  acquaintanceNameTooShort,
  acquaintanceRequestSchema,
  normalizeOrganizationName,
} from "../src";

describe("normalizeOrganizationName（知り合いを避ける。設計判断 207）", () => {
  it("法人の種類は、付けても付けなくても、前でも後ろでも、略記でも同じ名前にする", () => {
    const base = normalizeOrganizationName("サキニ");
    for (const name of [
      "株式会社サキニ",
      "サキニ株式会社",
      "（株）サキニ",
      "サキニ㈱",
      "サキニ(株)",
      "㍿サキニ",
      "株式会社 サキニ",
      "一般社団法人サキニ",
    ]) {
      expect(normalizeOrganizationName(name), name).toBe(base);
    }
  });

  it("英語の名前は、大文字と小文字・全角と半角・終わりの Inc. や Co., Ltd.・頭の The の違いをならす", () => {
    const base = normalizeOrganizationName("Sakini");
    for (const name of [
      "SAKINI",
      "Ｓａｋｉｎｉ",
      "Sakini Inc.",
      "Sakini Co., Ltd.",
      "Sakini Corporation",
      "Sakini K.K.",
      "The Sakini",
      "Sakini Inc. 株式会社",
    ]) {
      expect(normalizeOrganizationName(name), name).toBe(base);
    }
  });

  it("名前の途中の英単語や、単語の一部は外さない", () => {
    expect(normalizeOrganizationName("Disco")).toBe("disco");
    expect(normalizeOrganizationName("Inc Works")).toBe("incworks");
  });

  it("ひらがなとカタカナ・半角カナ・区切りの記号・旧字体・「々」をそろえる", () => {
    expect(normalizeOrganizationName("さきに")).toBe(normalizeOrganizationName("サキニ"));
    expect(normalizeOrganizationName("ｻｷﾆ")).toBe(normalizeOrganizationName("サキニ"));
    expect(normalizeOrganizationName("サキニ・ホールディングス")).toBe(
      normalizeOrganizationName("サキニ ホールディングス"),
    );
    expect(normalizeOrganizationName("髙島屋")).toBe(normalizeOrganizationName("高島屋"));
    expect(normalizeOrganizationName("佐々木工業")).toBe(normalizeOrganizationName("佐佐木工業"));
  });

  it("長音の「ー」と数字は残す（別の名前にならないように）", () => {
    expect(normalizeOrganizationName("サキニコーポレーション")).toBe("サキニコーポレーション");
    expect(normalizeOrganizationName("第1工場")).not.toBe(normalizeOrganizationName("第2工場"));
  });

  it("学校の言い換え（高等学校と高校など）をそろえる", () => {
    expect(normalizeOrganizationName("サキニ高等学校")).toBe(
      normalizeOrganizationName("サキニ高校"),
    );
    expect(normalizeOrganizationName("サキニ中学校")).toBe(normalizeOrganizationName("サキニ中学"));
    expect(normalizeOrganizationName("サキニ短期大学")).toBe(
      normalizeOrganizationName("サキニ短大"),
    );
    expect(normalizeOrganizationName("サキニ高等専門学校")).toBe(
      normalizeOrganizationName("サキニ高専"),
    );
    expect(normalizeOrganizationName("学校法人サキニ学園")).toBe(
      normalizeOrganizationName("サキニ学園"),
    );
    expect(normalizeOrganizationName("サキニ大学付属高校")).toBe(
      normalizeOrganizationName("サキニ大学附属高等学校"),
    );
  });

  it("略した名前や、英語とカタカナは同じにならない（画面で、よく使う呼び方も登録するよう案内する）", () => {
    expect(normalizeOrganizationName("サキニ大学")).not.toBe(normalizeOrganizationName("サキニ大"));
    expect(normalizeOrganizationName("Sakini")).not.toBe(normalizeOrganizationName("サキニ"));
  });

  it("符号の版は org:v1（ならし方を変えたら上げる）", () => {
    expect(ACQUAINTANCE_KEY_VERSION).toBe("org:v1");
  });
});

describe("登録できない名前", () => {
  it("ならすと1文字以下の名前は短すぎる", () => {
    expect(acquaintanceNameTooShort("株式会社")).toBe(true);
    expect(acquaintanceNameTooShort("（株）A")).toBe(true);
    expect(acquaintanceNameTooShort("・・・")).toBe(true);
    expect(acquaintanceNameTooShort("AB")).toBe(false);
  });

  it("「会社」「大学」などだけの名前は、どこのことか分からない", () => {
    for (const name of ["会社", "大学", "高等学校", "中学校", "公務員", "なし", "ひみつ", "N/A"]) {
      expect(acquaintanceNameIsGeneric(name), name).toBe(true);
    }
    expect(acquaintanceNameIsGeneric("サキニ大学")).toBe(false);
    expect(acquaintanceNameIsGeneric("横浜市役所")).toBe(false);
  });
});

describe("acquaintanceRequestSchema", () => {
  it("種類と名前を受け付ける（前後の空白は外す）", () => {
    expect(acquaintanceRequestSchema.parse({ kind: "school", name: "  サキニ大学 " })).toEqual({
      kind: "school",
      name: "サキニ大学",
    });
  });

  it("種類・空・長すぎる・短すぎる・どこか分からない名前は、それぞれの文言ではじく", () => {
    const message = (body: unknown) =>
      acquaintanceRequestSchema.safeParse(body).error?.issues.map((i) => i.message);
    expect(message({ kind: "club", name: "サキニ" })).toEqual([ACQUAINTANCE_TEXT.errors.kind]);
    expect(message({ kind: "workplace", name: " " })).toEqual([ACQUAINTANCE_TEXT.errors.empty]);
    expect(message({ kind: "workplace", name: "あ".repeat(101) })).toEqual([
      ACQUAINTANCE_TEXT.errors.tooLong,
    ]);
    expect(message({ kind: "workplace", name: "株式会社" })).toEqual([
      ACQUAINTANCE_TEXT.errors.tooShort,
    ]);
    expect(message({ kind: "school", name: "大学" })).toEqual([ACQUAINTANCE_TEXT.errors.generic]);
  });

  it("文言の上限の数は、登録できる数と同じ", () => {
    expect(ACQUAINTANCE_TEXT.full).toContain(String(ACQUAINTANCE_MAX));
    expect(ACQUAINTANCE_TEXT.errors.limit).toContain(String(ACQUAINTANCE_MAX));
  });
});

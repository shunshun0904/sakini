import { describe, expect, it } from "vitest";
import {
  ID_DOCUMENT_TEXT,
  calculateAge,
  documentImageHelp,
  isAdult,
  parseIsoDate,
  todayInJapan,
} from "../src/age";
import { DOCUMENT_TYPES, documentTypeLabel } from "../src/constants/labels";

describe("documentImageHelp（設計判断 167）", () => {
  it("どの書類も、法律が求める3つ（生年月日・書類の名称・発行者）を読み取れるように撮ってもらう", () => {
    for (const doc of DOCUMENT_TYPES) {
      expect(documentImageHelp(doc.value)).toContain(
        "生年月日、書類の名前、発行したところ（公安委員会など）が読み取れるように",
      );
    }
  });

  it("カードは表面だけで、裏面は要らないと伝える", () => {
    for (const type of ["drivers_license", "my_number_card", "residence_card"] as const) {
      expect(documentImageHelp(type)).toContain("表面の全体を撮影してください。裏面は要りません。");
    }
  });

  it("パスポートは顔写真のページを撮ってもらう（表面がないため）", () => {
    expect(documentImageHelp("passport")).toContain(
      "顔写真のページの全体を撮影してください。ほかのページは要りません。",
    );
  });

  it("書類を選ぶ前は、パスポートの撮る所も添える", () => {
    expect(documentImageHelp(null)).toContain(
      "表面（パスポートは顔写真のページ）の全体を撮影してください。裏面は要りません。",
    );
  });

  it("マイナ免許証の人には、マイナンバーカードを選んでもらう（選択肢の名前と同じ）", () => {
    const myNumber = DOCUMENT_TYPES.find((d) => d.value === "my_number_card");
    expect(ID_DOCUMENT_TEXT.myNaLicense).toContain(`「${myNumber?.label}」を選んでください`);
  });
});

describe("外国籍の方の書類（設計判断 184）", () => {
  it("書類の種類の欄で、外国のパスポートも使えることと、マイナ免許証の選び方を伝える", () => {
    expect(ID_DOCUMENT_TEXT.foreignPassport).toBe("パスポートは、日本以外の国のものも使えます。");
    expect(ID_DOCUMENT_TEXT.help).toBe(
      `${ID_DOCUMENT_TEXT.foreignPassport}${ID_DOCUMENT_TEXT.myNaLicense}`,
    );
  });

  it("特別永住者証明書は、在留カードと同じ選択肢で、表面だけを撮ってもらう（DB の値は変えない）", () => {
    expect(documentTypeLabel("residence_card")).toBe("在留カード・特別永住者証明書");
    expect(documentImageHelp("residence_card")).toContain(
      "表面の全体を撮影してください。裏面は要りません。",
    );
    expect(DOCUMENT_TYPES.map((d) => d.value)).toEqual([
      "drivers_license",
      "my_number_card",
      "passport",
      "residence_card",
    ]);
  });
});

describe("calculateAge", () => {
  it("誕生日の前日まではその年の年齢に達しない", () => {
    expect(calculateAge("2008-11-24", "2026-11-23")).toBe(17);
    expect(calculateAge("2008-11-23", "2026-11-23")).toBe(18);
  });

  it("2月29日生まれは、うるう年でない年は3月1日に年を取る", () => {
    expect(calculateAge("2008-02-29", "2026-02-28")).toBe(17);
    expect(calculateAge("2008-02-29", "2026-03-01")).toBe(18);
  });

  it("不正な日付は例外", () => {
    expect(() => calculateAge("2008-02-30", "2026-03-01")).toThrow();
  });
});

describe("isAdult", () => {
  it("18歳以上だけを true にする", () => {
    expect(isAdult("2008-11-23", "2026-11-23")).toBe(true);
    expect(isAdult("2008-11-24", "2026-11-23")).toBe(false);
  });
});

describe("parseIsoDate", () => {
  it("実在しない日付は null", () => {
    expect(parseIsoDate("2026-13-01")).toBeNull();
    expect(parseIsoDate("2026-02-29")).toBeNull();
    expect(parseIsoDate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
  });
});

describe("todayInJapan", () => {
  it("UTC の15時以降は日本の翌日になる", () => {
    expect(todayInJapan(new Date("2026-11-23T14:59:59Z"))).toBe("2026-11-23");
    expect(todayInJapan(new Date("2026-11-23T15:00:00Z"))).toBe("2026-11-24");
  });
});

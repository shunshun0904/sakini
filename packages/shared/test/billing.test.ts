import { describe, expect, it } from "vitest";
import {
  MEMBERSHIP_MONTHLY_YEN,
  MEMBERSHIP_PRICE_LABEL,
  PLAN_COLUMNS,
  PLAN_ROWS,
  formatYen,
  messagingIsFree,
  photoRequired,
  planColumnFor,
  toMessagingAccessReason,
} from "../src/billing";

const row = (id: (typeof PLAN_ROWS)[number]["id"]) => {
  const found = PLAN_ROWS.find((r) => r.id === id);
  if (!found) throw new Error(`row ${id} not found`);
  return found;
};

describe("料金のきまり", () => {
  it("本マッチング後のメッセージが無料なのは女性だけ", () => {
    expect(messagingIsFree("female")).toBe(true);
    expect(messagingIsFree("male")).toBe(false);
    expect(messagingIsFree("other")).toBe(false);
    expect(messagingIsFree(null)).toBe(false);
  });

  it("顔写真が必須なのは女性だけ", () => {
    expect(photoRequired("female")).toBe(true);
    expect(photoRequired("male")).toBe(false);
    expect(photoRequired("other")).toBe(false);
  });
});

describe("料金プランの比較の表", () => {
  it("すべての行に、すべての列の値がある", () => {
    for (const r of PLAN_ROWS) {
      for (const c of PLAN_COLUMNS) expect(r.cells[c.id]).toBeDefined();
    }
  });

  it("AIマッチングと本マッチングは、どの列でも無料で使える", () => {
    for (const id of ["ai_matching", "main_matching", "message_count"] as const) {
      expect(Object.values(row(id).cells).every((v) => v === true)).toBe(true);
    }
  });

  it("メッセージの行は、料金のきまり（女性は無料、ほかは有料会員だけ）と一致する", () => {
    expect(row("messaging").cells).toEqual({
      female: messagingIsFree("female"),
      free: messagingIsFree("male"),
      member: true,
    });
  });

  it("顔写真の行は、女性だけ必須", () => {
    const cells = row("face_photo").cells;
    expect(cells.female).toBe(photoRequired("female") ? "必須" : "任意");
    expect(cells.free).toBe(photoRequired("male") ? "必須" : "任意");
  });
});

describe("有料会員の料金", () => {
  it("月額 2,980円（税込）", () => {
    expect(MEMBERSHIP_MONTHLY_YEN).toBe(2980);
    expect(MEMBERSHIP_PRICE_LABEL).toBe("月額 2,980円（税込）");
  });

  it("金額は3桁ごとに区切る", () => {
    expect(formatYen(0)).toBe("0円");
    expect(formatYen(980)).toBe("980円");
    expect(formatYen(2980)).toBe("2,980円");
    expect(formatYen(1234567)).toBe("1,234,567円");
  });
});

describe("toMessagingAccessReason", () => {
  it("messaging_access() の理由をそろえる（知らない値は none）", () => {
    expect(toMessagingAccessReason("beta")).toBe("beta");
    expect(toMessagingAccessReason("female")).toBe("female");
    expect(toMessagingAccessReason("unknown")).toBe("none");
    expect(toMessagingAccessReason(undefined)).toBe("none");
  });
});

describe("planColumnFor", () => {
  it("messaging_access() の理由から、本人の列を選ぶ", () => {
    expect(planColumnFor("female")).toBe("female");
    expect(planColumnFor("subscribed")).toBe("member");
    expect(planColumnFor("none")).toBe("free");
    // β版の期間中は、正式公開の後に当てはまる列（無料会員）を示す
    expect(planColumnFor("beta")).toBe("free");
  });
});

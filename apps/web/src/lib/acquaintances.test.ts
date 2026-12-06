import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { acquaintanceKey, loadAcquaintances } = await import("./acquaintances");
const { identityNameKeys } = await import("./identity-keys");

const secret = "k".repeat(32);

describe("知り合いを避けるための名前の符号（設計判断 207）", () => {
  it("16進の64文字で、同じ名前（表記の揺れを含む）なら同じ符号になる", () => {
    const key = acquaintanceKey("株式会社サキニ", secret);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(acquaintanceKey("ｻｷﾆ㈱", secret)).toBe(key);
    expect(acquaintanceKey("  さきに　", secret)).toBe(key);
  });

  it("違う名前・違う鍵なら違う符号になる", () => {
    const key = acquaintanceKey("サキニ大学", secret);
    expect(acquaintanceKey("サキニ大", secret)).not.toBe(key);
    expect(acquaintanceKey("サキニ大学", "x".repeat(32))).not.toBe(key);
  });

  it("ならすと空になる名前には、符号を作らない", () => {
    expect(acquaintanceKey("株式会社", secret)).toBeNull();
    expect(acquaintanceKey("・・・", secret)).toBeNull();
  });

  it("氏名の符号（name:v1）とは重ならない（頭の印が違う）", () => {
    const [nameKey] = identityNameKeys(
      { familyName: "サキニ", givenName: "", birthDate: "2000-01-01" },
      secret,
    );
    expect(acquaintanceKey("サキニ", secret)).not.toBe(nameKey);
  });
});

describe("登録した名前の一覧を読む", () => {
  it("種類と登録した日だけを返し、知らない種類の行は出さない", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        { id: "a", kind: "workplace", created_at: "2026-12-06T00:00:00Z" },
        { id: "b", kind: "unknown", created_at: "2026-12-06T00:00:01Z" },
        { id: "c", kind: "school", created_at: "2026-12-06T00:00:02Z" },
      ],
      error: null,
    });
    const items = await loadAcquaintances({ rpc } as never);
    expect(rpc).toHaveBeenCalledWith("list_my_acquaintance_keys");
    expect(items).toEqual([
      { id: "a", kind: "workplace", createdAt: "2026-12-06T00:00:00Z" },
      { id: "c", kind: "school", createdAt: "2026-12-06T00:00:02Z" },
    ]);
  });

  it("DB のエラーはそのまま投げる", async () => {
    const failure = { code: "42501", message: "denied" };
    const rpc = vi.fn().mockResolvedValue({ data: null, error: failure });
    await expect(loadAcquaintances({ rpc } as never)).rejects.toBe(failure);
  });
});

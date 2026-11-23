import { describe, expect, it } from "vitest";
import { buildUserObjectPath, isOwnObjectPath } from "../src";

describe("Storage のパス", () => {
  const uid = "11111111-1111-1111-1111-111111111111";

  it("利用者のフォルダの下に作る", () => {
    expect(buildUserObjectPath(uid, "abc", "image/jpeg")).toBe(`${uid}/abc.jpg`);
    expect(() => buildUserObjectPath(uid, "abc", "application/pdf")).toThrow();
  });

  it("自分のフォルダ直下のパスだけを許す", () => {
    expect(isOwnObjectPath(uid, `${uid}/abc.jpg`)).toBe(true);
    expect(isOwnObjectPath(uid, `${uid}/`)).toBe(false);
    expect(isOwnObjectPath(uid, `${uid}/../other/abc.jpg`)).toBe(false);
    expect(isOwnObjectPath(uid, `22222222-2222-2222-2222-222222222222/abc.jpg`)).toBe(false);
  });
});

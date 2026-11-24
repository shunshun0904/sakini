import { describe, expect, it } from "vitest";
import { isOlderThan } from "../src";

describe("アプリのバージョンの比較", () => {
  it("前の数字から順に比べる", () => {
    expect(isOlderThan("0.1.0", "0.2.0")).toBe(true);
    expect(isOlderThan("0.2.0", "0.2.0")).toBe(false);
    expect(isOlderThan("0.10.0", "0.9.9")).toBe(false);
    expect(isOlderThan("1.0", "1.0.1")).toBe(true);
    expect(isOlderThan("1.0.1", "1.0")).toBe(false);
    expect(isOlderThan("2.0.0-beta", "2.0.0")).toBe(false);
  });

  it("最低バージョンが 0.0.0 なら、案内を出さない", () => {
    expect(isOlderThan("0.1.0", "0.0.0")).toBe(false);
  });

  it("最低バージョンが読めないときは、案内を出さない（書き間違いで全員を止めない）", () => {
    expect(isOlderThan("0.1.0", "")).toBe(false);
    expect(isOlderThan("0.1.0", "v1")).toBe(false);
    expect(isOlderThan("0.1.0", "1.x")).toBe(false);
  });

  it("アプリの側が読めないときは 0 とみなす", () => {
    expect(isOlderThan("unknown", "0.2.0")).toBe(true);
  });
});

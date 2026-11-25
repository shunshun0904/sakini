import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { normalizeIp, signalHash, signalSecret } = await import("./account-signals");
const { clientIp } = await import("./http");

describe("端末と通信元の記録（設計判断 100）", () => {
  it("鍵付きのハッシュにする（同じ値は同じハッシュ、種類や鍵が違えば別のハッシュ）", () => {
    const secret = "x".repeat(32);
    const hash = signalHash("ip", "192.0.2.10", secret);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(signalHash("ip", "192.0.2.10", secret)).toBe(hash);
    expect(signalHash("device", "192.0.2.10", secret)).not.toBe(hash);
    expect(signalHash("ip", "192.0.2.10", "y".repeat(32))).not.toBe(hash);
    expect(hash).not.toContain("192");
  });

  it("本番では鍵がなければ記録しない（手元は決まった鍵で動かす）", () => {
    expect(signalSecret({ APP_ENV: "production" })).toBeNull();
    expect(signalSecret({ APP_ENV: "production", ACCOUNT_SIGNAL_SECRET: "short" })).toBeNull();
    const secret = "s".repeat(40);
    expect(signalSecret({ APP_ENV: "production", ACCOUNT_SIGNAL_SECRET: secret })).toBe(secret);
    expect(signalSecret({})).not.toBeNull();
  });

  it("IPv4 はそのまま、IPv6 は前半の64ビットにまとめる。IP でないものは残さない", () => {
    expect(normalizeIp("192.0.2.10")).toBe("192.0.2.10");
    expect(normalizeIp("::ffff:192.0.2.10")).toBe("192.0.2.10");
    expect(normalizeIp("2001:db8:85a3:0:1:2:3:4")).toBe("2001:db8:85a3:0::/64");
    expect(normalizeIp("2001:db8:85a3::9")).toBe("2001:db8:85a3:0::/64");
    expect(normalizeIp("2001:db8::")).toBe("2001:db8:0:0::/64");
    expect(normalizeIp("unknown")).toBeNull();
  });

  it("手がかりにならない住所（手元・家や会社の中・リンクローカル）は残さない", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.5",
      "192.168.1.10",
      "169.254.0.1",
      "100.64.1.1",
      "::1",
      "::",
      "fe80::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(normalizeIp(ip), ip).toBeNull();
    }
    expect(normalizeIp("172.32.0.1")).toBe("172.32.0.1");
    expect(normalizeIp("100.128.0.1")).toBe("100.128.0.1");
  });

  it("リクエスト元の IP は、ロードバランサーが最後に足した値を使う（先頭は送り手が書ける）", () => {
    const spoofed = new Request("https://sakini.example.jp/api/x", {
      headers: { "x-forwarded-for": "203.0.113.99, 198.51.100.7" },
    });
    expect(clientIp(spoofed)).toBe("198.51.100.7");
    const direct = new Request("https://sakini.example.jp/api/x", {
      headers: { "x-forwarded-for": "198.51.100.7" },
    });
    expect(clientIp(direct)).toBe("198.51.100.7");
    expect(clientIp(new Request("https://sakini.example.jp/api/x"))).toBe("unknown");
  });
});

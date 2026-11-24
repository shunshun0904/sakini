import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, createNonce } from "./csp";

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split("; ").map((d) => {
      const [name, ...values] = d.split(" ");
      return [name ?? "", values.join(" ")];
    }),
  );
}

describe("Content-Security-Policy", () => {
  it("本番：nonce の付いたスクリプトだけを動かし、読み込み先を Supabase と Sentry に絞る", () => {
    const csp = directives(
      contentSecurityPolicy({
        nonce: "abc123",
        supabaseUrl: "https://example.supabase.co",
        sentryDsn: "https://publickey@o1.ingest.us.sentry.io/42",
        isDev: false,
        https: true,
      }),
    );
    expect(csp.get("script-src")).toBe("'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp.get("connect-src")).toBe(
      "'self' https://example.supabase.co wss://example.supabase.co https://o1.ingest.us.sentry.io",
    );
    expect(csp.get("img-src")).toBe("'self' blob: data: https://example.supabase.co");
    expect(csp.get("frame-ancestors")).toBe("'none'");
    expect(csp.get("object-src")).toBe("'none'");
    expect(csp.has("upgrade-insecure-requests")).toBe(true);
    // DSN の鍵（publickey）は CSP に載せない
    expect([...csp.values()].join(" ")).not.toContain("publickey");
  });

  it("ローカル：http の Supabase と Realtime（ws）を許し、https に上げない", () => {
    const csp = directives(
      contentSecurityPolicy({
        nonce: "n",
        supabaseUrl: "http://127.0.0.1:54321",
        isDev: true,
        https: false,
      }),
    );
    expect(csp.get("connect-src")).toBe("'self' http://127.0.0.1:54321 ws://127.0.0.1:54321");
    expect(csp.get("script-src")).toContain("'unsafe-eval'");
    expect(csp.has("upgrade-insecure-requests")).toBe(false);
  });

  it("DSN が壊れていても CSP は作れる（送り先を足さないだけ）", () => {
    const csp = directives(
      contentSecurityPolicy({
        nonce: "n",
        supabaseUrl: "https://example.supabase.co",
        sentryDsn: "not a url",
        isDev: false,
        https: true,
      }),
    );
    expect(csp.get("connect-src")).toBe(
      "'self' https://example.supabase.co wss://example.supabase.co",
    );
  });

  it("nonce は毎回ちがう", () => {
    expect(createNonce()).not.toBe(createNonce());
  });
});

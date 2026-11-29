import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const API_DIR = fileURLToPath(new URL("../app/api", import.meta.url));

/** 回数制限を掛けない API と、その理由（運営の API（admin/）は二要素認証済みの運営者だけなので除く） */
const EXEMPT: Record<string, string> = {
  "billing/webhook": "Stripe からの通知。署名で確かめ、止めると有料会員の状態がずれる",
};

function routeDirs(dir: string, base = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (!statSync(full).isDirectory()) return name === "route.ts" ? [base] : [];
    return routeDirs(full, base ? `${base}/${name}` : name);
  });
}

describe("回数制限（設計判断 67）", () => {
  it("書き込む API は、どれも回数制限を掛ける", () => {
    const missing = routeDirs(API_DIR).filter((route) => {
      if (route.startsWith("admin/") || route in EXEMPT) return false;
      const source = readFileSync(path.join(API_DIR, route, "route.ts"), "utf8");
      const writes = /export const (POST|PUT|PATCH|DELETE)\b/.test(source);
      // ログインした人は本人の回数（enforceRateLimit。上限で 429 にせず別の返事をするときは consumeRateLimit）、
      // ログインしていない人は IP の回数（enforceIpRateLimit）
      return writes && !/(enforce(Ip)?|consume)RateLimit\(/.test(source);
    });
    expect(missing).toEqual([]);
  });

  it("調べる対象の API が見つかっている（ディレクトリを読み違えていない）", () => {
    const routes = routeDirs(API_DIR);
    expect(routes).toContain("consent");
    expect(routes).toContain("billing/checkout");
    expect(routes).toContain("proposals/[id]/respond");
  });
});

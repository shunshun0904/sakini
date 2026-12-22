import { readFileSync } from "node:fs";
import { getRewrittenUrl, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GOOGLE_TAG_HEADER, GOOGLE_TAG_VALUE } from "@/lib/analytics";
import { updateSession } from "@/lib/supabase/proxy";
import { config, proxy } from "./proxy";

// セッションの更新（Supabase）は、ここでは呼ばずに、リクエストの見出しをそのまま引き継ぐ形にする（未ログイン）
vi.mock("@/lib/supabase/proxy", async () => {
  const { NextResponse } = await import("next/server");
  return {
    updateSession: vi.fn(async (request: NextRequest) => ({
      response: NextResponse.next({ request }),
      userId: null as string | null,
    })),
  };
});

/**
 * 企業サイトの出し分け（設計判断 181）。企業サイトのホスト名で開いたら public/corporate のファイルだけを出し、
 * サキニのホスト名では企業サイトのファイルを出さない。ここで確かめる道は、セッション（Supabase）を見る前に返る
 */
const CORPORATE = "corp.sakini.example.jp";
const SAKINI = "sakini.example.jp";

function request(
  host: string,
  pathname: string,
  method = "GET",
  headers: Record<string, string> = {},
) {
  return new NextRequest(`https://${host}${pathname}`, { method, headers: { host, ...headers } });
}

const copied = (name: string) =>
  readFileSync(new URL(`../public/corporate/${name}`, import.meta.url));

describe("企業サイトのホスト名で開いたとき（設計判断 181）", () => {
  beforeEach(() => {
    vi.stubEnv("CORPORATE_HOST", CORPORATE);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("トップは企業サイトの index.html を出し、企業サイトの CSP を付ける", async () => {
    const response = await proxy(request(CORPORATE, "/?utm_source=x"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(Buffer.from(await response.arrayBuffer()).equals(copied("index.html"))).toBe(true);
    expect(response.headers.get("content-security-policy")).toContain(
      "style-src 'self' https://fonts.googleapis.com",
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("一覧にあるファイルを出す", async () => {
    for (const name of ["founder.html", "styles.css", "sim.js", "favicon.svg"]) {
      const response = await proxy(request(CORPORATE, `/${name}`));
      expect(response.status, name).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(copied(name)), name).toBe(true);
    }
  });

  it("HEAD は中身を返さず、同じ ETag なら 304 を返す", async () => {
    const head = await proxy(request(CORPORATE, "/", "HEAD"));
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    const etag = head.headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    const again = await proxy(request(CORPORATE, "/", "GET", { "if-none-match": etag }));
    expect(again.status).toBe(304);
  });

  it("サキニの画面・API・Cookie を使うものは出さない（404）", async () => {
    for (const pathname of ["/admin", "/login", "/api/contact", "/robots.txt", "/invite/ABC"]) {
      const response = await proxy(request(CORPORATE, pathname));
      expect(response.status, pathname).toBe(404);
      expect(getRewrittenUrl(response), pathname).toBeNull();
      expect(response.headers.get("set-cookie"), pathname).toBeNull();
    }
  });

  it("GET と HEAD のほかは受けない（405）", async () => {
    const response = await proxy(request(CORPORATE, "/", "POST"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
  });

  it("サキニのホスト名では、企業サイトのファイルを置いた場所を出さない", async () => {
    for (const pathname of ["/corporate", "/corporate/index.html", "/corporate/favicon.svg"]) {
      const response = await proxy(request(SAKINI, pathname));
      expect(response.status, pathname).toBe(404);
    }
  });

  it("サキニのホスト名の robots.txt と一番上の画像は、セッションを見ずにそのまま出す", async () => {
    for (const pathname of ["/robots.txt", "/sitemap.xml", "/favicon.ico", "/apple-icon.png"]) {
      const response = await proxy(request(SAKINI, pathname));
      expect(response.headers.get("x-middleware-next"), pathname).toBe("1");
      expect(getRewrittenUrl(response), pathname).toBeNull();
    }
  });
});

describe("企業サイトのホスト名が決まっていないとき", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("どのホスト名も企業サイトにしない", async () => {
    vi.stubEnv("CORPORATE_HOST", "");
    const response = await proxy(request(CORPORATE, "/robots.txt"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("proxy を通す道（matcher。設計判断 181）", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });

  it("画面と、企業サイトで出し分ける一番上の階層のファイルは通す", () => {
    for (const url of ["/", "/login", "/api/health", "/robots.txt", "/sitemap.xml"]) {
      expect(matches(url), url).toBe(true);
    }
    for (const url of [
      "/favicon.svg",
      "/favicon.ico",
      "/manifest.webmanifest",
      "/sw.js",
      "/styles.css",
    ]) {
      expect(matches(url), url).toBe(true);
    }
    expect(matches("/corporate/favicon.svg")).toBe(true);
  });

  it("静的ファイル・画像最適化・下の階層の画像・ロードバランサーの見張りは通さない", () => {
    for (const url of [
      "/_next/static/chunks/main.js",
      "/_next/image?url=%2Ficons%2Fa.png&w=64&q=75",
      "/api/health/live",
      "/icons/icon-192.png",
      "/backdrops/a.webp",
    ]) {
      expect(matches(url), url).toBe(false);
    }
  });
});

describe("Google タグを最初の HTML に置く印（設計判断 121）", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-TEST12345");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** proxy が画面の描画へ引き継ぐリクエストの見出し（NextResponse.next({ request }) が載せる形） */
  const forwarded = (response: Response) =>
    response.headers.get(`x-middleware-request-${GOOGLE_TAG_HEADER}`);

  it("測る画面では、リクエストに印を載せる（外から送られた値は使わない）", async () => {
    for (const pathname of ["/", "/privacy", "/login", "/invite/ABCD1234"]) {
      const response = await proxy(request(SAKINI, pathname, "GET", { [GOOGLE_TAG_HEADER]: "x" }));
      expect(forwarded(response), pathname).toBe(GOOGLE_TAG_VALUE);
    }
  });

  it("読み込まない画面（メールのリンク・管理画面・運営者）では載せず、外から送られた見出しも消す", async () => {
    vi.mocked(updateSession).mockImplementation(async (req) => ({
      response: NextResponse.next({ request: req }),
      userId: "logged-in",
    }));
    try {
      for (const pathname of ["/auth/confirm", "/admin", "/admin/reports", "/operator/mfa"]) {
        const response = await proxy(
          request(SAKINI, pathname, "GET", { [GOOGLE_TAG_HEADER]: GOOGLE_TAG_VALUE }),
        );
        expect(response.headers.get("x-middleware-next"), pathname).toBe("1");
        expect(forwarded(response), pathname).toBeNull();
        expect(
          response.headers.get("x-middleware-override-headers")?.split(","),
          pathname,
        ).not.toContain(GOOGLE_TAG_HEADER);
      }
    } finally {
      vi.mocked(updateSession).mockReset();
    }
  });

  it("測定 ID がなければ載せない", async () => {
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "");
    const response = await proxy(
      request(SAKINI, "/", "GET", { [GOOGLE_TAG_HEADER]: GOOGLE_TAG_VALUE }),
    );
    expect(forwarded(response)).toBeNull();
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CORPORATE_FILES } from "./corporate-files";
import {
  corporateContentSecurityPolicy,
  corporateFileName,
  isCorporateDirPath,
  isCorporateHost,
  normalizeHost,
  readCorporateFile,
} from "./corporate-site";

/** 企業サイトのファイルを置く場所（scripts/sync-corporate-site.mjs が写す先） */
const PUBLIC_CORPORATE = fileURLToPath(new URL("../../public/corporate", import.meta.url));
const html = CORPORATE_FILES.filter((name) => name.endsWith(".html")).map((name) => ({
  name,
  text: readFileSync(`${PUBLIC_CORPORATE}/${name}`, "utf8"),
}));

describe("企業サイトのホスト名（設計判断 178）", () => {
  it("ホスト名を比べられる形にする", () => {
    expect(normalizeHost("Corp.Sakini.Example.JP")).toBe("corp.sakini.example.jp");
    expect(normalizeHost("corp.sakini.example.jp:443")).toBe("corp.sakini.example.jp");
    expect(normalizeHost(" corp.sakini.example.jp. ")).toBe("corp.sakini.example.jp");
    expect(normalizeHost("")).toBeNull();
    expect(normalizeHost(undefined)).toBeNull();
  });

  it("企業サイトのホスト名のときだけ、企業サイトとして扱う", () => {
    expect(isCorporateHost("corp.sakini.example.jp", "corp.sakini.example.jp")).toBe(true);
    expect(isCorporateHost("CORP.sakini.example.jp:3000", "corp.sakini.example.jp")).toBe(true);
    expect(isCorporateHost("sakini.example.jp", "corp.sakini.example.jp")).toBe(false);
    expect(isCorporateHost("www.sakini.example.jp", "corp.sakini.example.jp")).toBe(false);
  });

  it("企業サイトのホスト名が決まっていない間は、どのホスト名も企業サイトにしない", () => {
    expect(isCorporateHost("corp.sakini.example.jp", "")).toBe(false);
    expect(isCorporateHost("corp.sakini.example.jp", undefined)).toBe(false);
    expect(isCorporateHost(null, "")).toBe(false);
  });
});

describe("企業サイトで出すファイル（設計判断 178）", () => {
  it("一覧が public/corporate の中身と一致する（写したら scripts/sync-corporate-site.mjs で一覧も作り直す）", () => {
    expect([...CORPORATE_FILES]).toEqual(readdirSync(PUBLIC_CORPORATE).sort());
  });

  it("トップは index.html、ほかは一覧にある一番上の階層のファイルだけを出す", () => {
    expect(corporateFileName("/")).toBe("index.html");
    expect(corporateFileName("/index.html")).toBe("index.html");
    expect(corporateFileName("/founder.html")).toBe("founder.html");
    expect(corporateFileName("/styles.css")).toBe("styles.css");
    expect(corporateFileName("/favicon.svg")).toBe("favicon.svg");
  });

  it("一覧にない道（サキニの画面・API・下の階層）は出さない", () => {
    for (const pathname of [
      "/admin",
      "/login",
      "/api/contact",
      "/robots.txt",
      "/classic/",
      "/corporate/index.html",
      "/founder",
      "/.well-known/assetlinks.json",
    ]) {
      expect(corporateFileName(pathname), pathname).toBeNull();
    }
  });

  it("ファイルを読み、種類に合う Content-Type と、中身から作る ETag を付ける", async () => {
    const index = await readCorporateFile("index.html");
    expect(Buffer.from(index.body).equals(readFileSync(`${PUBLIC_CORPORATE}/index.html`))).toBe(
      true,
    );
    expect(index.contentType).toBe("text/html; charset=utf-8");
    expect(index.etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect((await readCorporateFile("index.html")).etag).toBe(index.etag);
    expect((await readCorporateFile("styles.css")).contentType).toBe("text/css; charset=utf-8");
    expect((await readCorporateFile("sim.js")).contentType).toBe("text/javascript; charset=utf-8");
    expect((await readCorporateFile("favicon.svg")).contentType).toBe("image/svg+xml");
  });

  it("サキニのホスト名では、企業サイトのファイルを置いた場所を出さない", () => {
    expect(isCorporateDirPath("/corporate")).toBe(true);
    expect(isCorporateDirPath("/corporate/index.html")).toBe(true);
    expect(isCorporateDirPath("/corporate-news")).toBe(false);
    expect(isCorporateDirPath("/")).toBe(false);
  });
});

describe("企業サイトの CSP（設計判断 178）", () => {
  it("スクリプトは自分のファイルだけ、スタイルと文字は Google Fonts も許す", () => {
    const csp = corporateContentSecurityPolicy({ https: true });
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self' https://fonts.googleapis.com");
    expect(csp).toContain("font-src https://fonts.gstatic.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("http で動かすとき（開発）は、読み込みを https に上げない", () => {
    expect(corporateContentSecurityPolicy({ https: false })).not.toContain(
      "upgrade-insecure-requests",
    );
  });

  // 写した HTML が CSP に合っているか。合わないものが入ったら、CSP を直すか、元のサイトを直してから写す
  it("HTML に埋め込みのスクリプト・スタイル・イベントの属性がない", () => {
    expect(html.length).toBeGreaterThan(0);
    for (const { name, text } of html) {
      expect(text, name).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/i);
      expect(text, name).not.toMatch(/<style[\s>]/i);
      expect(text, name).not.toMatch(/\sstyle=/i);
      expect(text, name).not.toMatch(/\son[a-z]+=/i);
    }
  });

  it("HTML が読み込むスクリプトは自分のファイル、スタイルは自分のファイルか Google Fonts だけ", () => {
    for (const { name, text } of html) {
      for (const [, src] of text.matchAll(/<script[^>]*\ssrc="([^"]+)"/gi)) {
        expect(src, name).not.toMatch(/^(?:[a-z]+:)?\/\//i);
      }
      for (const [tag] of text.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/gi)) {
        const href = /\shref="([^"]+)"/i.exec(tag)?.[1] ?? "";
        expect(
          !/^(?:[a-z]+:)?\/\//i.test(href) || href.startsWith("https://fonts.googleapis.com/"),
          `${name}: ${href}`,
        ).toBe(true);
      }
    }
  });
});

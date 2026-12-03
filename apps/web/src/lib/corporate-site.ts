import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { CORPORATE_FILES } from "./corporate-files";

/**
 * 企業サイト（株式会社 Agent Dynamics。設計判断 181）。サキニと同じロードバランサーと画面のタスクで、
 * 企業サイトのホスト名（CORPORATE_HOST。Terraform の corporate_domain）で開いたときだけ、public/corporate の
 * ファイルを出す。サキニの画面と API は、企業サイトのホスト名では出さない（proxy.ts）。
 * 中身は agent_dynamics のリポジトリから写す（scripts/sync-corporate-site.mjs。一覧は corporate-files.ts）
 */

/** public の中で、企業サイトのファイルを置く場所。サキニのホスト名では出さない */
export const CORPORATE_DIR = "/corporate";

const FILES: ReadonlySet<string> = new Set(CORPORATE_FILES);

/** Google Fonts（企業サイトが文字の形を読む先） */
const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com";
const GOOGLE_FONTS_FILES = "https://fonts.gstatic.com";

/** ファイルの種類ごとの Content-Type（写してよい種類は scripts/sync-corporate-site.mjs と同じ） */
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
};

/** ホスト名を比べられる形にする（小文字にし、ポートと末尾の . を外す）。空なら null */
export function normalizeHost(value: string | null | undefined): string | null {
  const host = (value ?? "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  return host === "" ? null : host;
}

/** 企業サイトのホスト名で開いたか。企業サイトのホスト名が決まっていない（空の）間は、いつも false */
export function isCorporateHost(
  requestHost: string | null | undefined,
  corporateHost: string | null | undefined,
): boolean {
  const target = normalizeHost(corporateHost);
  return target !== null && normalizeHost(requestHost) === target;
}

/**
 * 企業サイトのホスト名で開いた道に対応するファイルの名前。出さない道なら null。
 * 出すのは、一覧（CORPORATE_FILES）にある一番上の階層のファイルだけ。/ は index.html
 */
export function corporateFileName(pathname: string): string | null {
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  return FILES.has(name) ? name : null;
}

/** 企業サイトのファイルを置いた場所か（サキニのホスト名では 404 にする） */
export function isCorporateDirPath(pathname: string): boolean {
  return pathname === CORPORATE_DIR || pathname.startsWith(`${CORPORATE_DIR}/`);
}

export type CorporateFile = {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
  /** 中身から作る ETag（同じ中身なら、ブラウザに 304 を返す） */
  etag: string;
};

const cache = new Map<string, CorporateFile>();

/**
 * 企業サイトのファイルを読む（name は corporateFileName が返したもの）。
 * ファイルはイメージに入ったまま変わらないので、本番では1度読んだら覚えておく。
 * 書き換えではなくここで読むのは、standalone の Next.js が proxy の書き換え（rewrite）の行き先を
 * 外のサイトとして扱い、public のファイルに届かないため（設計判断 181）
 */
export async function readCorporateFile(name: string): Promise<CorporateFile> {
  const cached = cache.get(name);
  if (cached) return cached;
  // 画面のサーバーは apps/web で動く（standalone の server.js も、自分の場所へ移ってから動く）
  const body = new Uint8Array(
    await readFile(path.join(process.cwd(), "public", CORPORATE_DIR, name)),
  );
  const file: CorporateFile = {
    body,
    contentType: CONTENT_TYPES[path.extname(name).toLowerCase()] ?? "application/octet-stream",
    etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`,
  };
  if (process.env.NODE_ENV === "production") cache.set(name, file);
  return file;
}

/**
 * 企業サイトの Content-Security-Policy。HTML・CSS・JS をそのまま出す静的なサイトなので、スクリプトは
 * 自分のファイルだけ、スタイルは自分のファイルと Google Fonts だけにする（style 属性と埋め込みのスクリプトは使わない）
 */
export function corporateContentSecurityPolicy(options: { https: boolean }): string {
  return [
    `default-src 'self'`,
    `script-src 'self'`,
    `style-src 'self' ${GOOGLE_FONTS_CSS}`,
    `font-src ${GOOGLE_FONTS_FILES}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(options.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

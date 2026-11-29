// このファイルは scripts/sync-corporate-site.mjs が作る（手で書き換えない。設計判断 154）

/** 企業サイトとして出すファイル（public/corporate の中身。名前の順） */
export const CORPORATE_FILES = [
  "favicon.svg",
  "founder.html",
  "index.html",
  "sim.js",
  "styles.css",
] as const;

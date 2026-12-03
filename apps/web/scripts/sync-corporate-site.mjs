// 企業サイト（株式会社 Agent Dynamics）のファイルを、agent_dynamics のリポジトリから写す（設計判断 181）。
//   使い方: pnpm --filter @sakini/web corporate:sync <agent_dynamics のリポジトリの場所>
// 写す先は public/corporate。企業サイトのホスト名（CORPORATE_HOST）で開いたときだけ、proxy.ts がここのファイルを出す。
// 写すのは public の一番上の階層のファイルだけ。下の階層（classic/ など）は写さない（Next.js が末尾の / を外して
// 転送するので、/classic/ の中の相対のリンクが崩れる）。Cloudflare Pages の設定（_headers）も写さない
// （応答の見出しは next.config.ts と proxy.ts が付ける）。
// 最後に、出してよいファイルの一覧（src/lib/corporate-files.ts）を作り直す
import { copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const DEST = path.join(WEB, "public", "corporate");
const LIST = path.join(WEB, "src", "lib", "corporate-files.ts");

/** 写さないファイル（Cloudflare Pages だけが読む設定） */
const SKIP = new Set(["_headers", "_redirects"]);
/** 出してよい名前（URL にそのまま使える文字だけ）と種類 */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TYPES = new Set([
  ".html",
  ".css",
  ".js",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".txt",
  ".xml",
  ".webmanifest",
]);

const arg = process.argv[2]?.trim();
if (!arg) {
  console.error(
    "使い方: pnpm --filter @sakini/web corporate:sync <agent_dynamics のリポジトリの場所>",
  );
  process.exit(1);
}
// pnpm --filter は apps/web で動かすので、相対の場所はコマンドを打った場所（INIT_CWD）から読む
const source = path.join(path.resolve(process.env.INIT_CWD ?? process.cwd(), arg), "public");

let entries;
try {
  entries = readdirSync(source, { withFileTypes: true });
} catch {
  console.error(`${source} が読めません（agent_dynamics のリポジトリの場所を渡してください）`);
  process.exit(1);
}

const files = [];
for (const entry of entries) {
  if (SKIP.has(entry.name)) continue;
  const full = path.join(source, entry.name);
  if (entry.isDirectory()) {
    console.warn(`写さない：${entry.name}/（下の階層は配らない）`);
    continue;
  }
  // シンボリックリンクなど、ふつうのファイルでないものは写さない
  if (!lstatSync(full).isFile()) {
    console.warn(`写さない：${entry.name}（ふつうのファイルでない）`);
    continue;
  }
  if (!NAME.test(entry.name) || !TYPES.has(path.extname(entry.name).toLowerCase())) {
    console.error(
      `${entry.name} は名前か種類が決まりに合いません（英数字と . _ - だけ、HTML・CSS・JS・画像など）`,
    );
    process.exit(1);
  }
  files.push(entry.name);
}
files.sort();
if (!files.includes("index.html")) {
  console.error(`${source} に index.html がありません`);
  process.exit(1);
}

rmSync(DEST, { recursive: true, force: true });
mkdirSync(DEST, { recursive: true });
for (const name of files) copyFileSync(path.join(source, name), path.join(DEST, name));

const code = `// このファイルは scripts/sync-corporate-site.mjs が作る（手で書き換えない。設計判断 181）

/** 企業サイトとして出すファイル（public/corporate の中身。名前の順） */
export const CORPORATE_FILES = ${JSON.stringify(files)} as const;
`;
const prettier = await import("prettier");
const options = (await prettier.resolveConfig(LIST)) ?? {};
writeFileSync(LIST, await prettier.format(code, { ...options, filepath: LIST }));

console.log(`${files.length} 個のファイルを public/corporate に写しました：${files.join("、")}`);

/**
 * アプリアイコンの PNG を、元の SVG（public/icons/*.svg）から作り直す。
 *   pnpm --filter @sakini/web exec node scripts/render-icons.mjs
 * デザインを変えたら、src/app/icon.svg と src/components/brand-mark.tsx も同じ形にそろえる。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// [元の SVG, 書き出す PNG, 一辺の画素数, 角を丸めるか（丸めない＝角まで塗る）]
const TARGETS = [
  ["public/icons/sakini.svg", "src/app/apple-icon.png", 180, false],
  ["public/icons/sakini.svg", "public/icons/sakini-192.png", 192, true],
  ["public/icons/sakini.svg", "public/icons/sakini-512.png", 512, true],
  ["public/icons/sakini-maskable.svg", "public/icons/sakini-maskable-512.png", 512, false],
];

const browser = await chromium.launch();
try {
  for (const [source, output, size, rounded] of TARGETS) {
    const svg = await readFile(path.join(root, source), "utf8");
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const radius = rounded ? Math.round(size * 0.2237) : 0;
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}div{width:${size}px;height:${size}px;` +
        `border-radius:${radius}px;overflow:hidden}svg{display:block;width:100%;height:100%}</style>` +
        `<div>${svg}</div>`,
    );
    await page
      .locator("div")
      .screenshot({ path: path.join(root, output), omitBackground: rounded });
    await page.close();
    console.log(`${output}（${size}×${size}）`);
  }
} finally {
  await browser.close();
}

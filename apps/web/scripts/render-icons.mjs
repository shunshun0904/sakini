/**
 * アプリアイコンの PNG を、元の SVG（public/icons/*.svg）から作り直す。
 *   pnpm --filter @sakini/web exec node scripts/render-icons.mjs
 * デザインを変えたら、src/app/icon.svg と src/components/brand-mark.tsx も同じ形にそろえる。
 * アプリ（apps/mobile/assets）のアイコンと起動画面の PNG はここでは作らず、Google Play の掲載用の store-icon.png だけ作る。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// [元の SVG, 書き出す PNG, 一辺の画素数, 形]
// square：角まで塗る（角は OS やストアが丸める）。rounded：角を丸め、外を透明にする。
// store：square と同じ絵を、アルファ付きの 32 ビット PNG で書き出す（Google Play のアイコンの条件。画面の撮影は、
//   不透明な絵だとアルファを落として書き出すので、canvas から書き出す。設計判断 172）
const TARGETS = [
  ["public/icons/sakini.svg", "src/app/apple-icon.png", 180, "square"],
  ["public/icons/sakini.svg", "public/icons/sakini-192.png", 192, "rounded"],
  ["public/icons/sakini.svg", "public/icons/sakini-512.png", 512, "rounded"],
  ["public/icons/sakini-maskable.svg", "public/icons/sakini-maskable-512.png", 512, "square"],
  ["public/icons/sakini.svg", "../mobile/assets/store-icon.png", 512, "store"],
];

/** store の PNG を canvas で作り、base64 で返す（ブラウザの中で動く） */
function storePng(size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  canvas.getContext("2d").drawImage(document.images[0], 0, 0, size, size);
  return canvas.toDataURL("image/png").split(",")[1];
}

const browser = await chromium.launch();
try {
  for (const [source, output, size, shape] of TARGETS) {
    const svg = await readFile(path.join(root, source), "utf8");
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    if (shape === "store") {
      // canvas に描く絵の大きさを決めるため、SVG に一辺の画素数を書き込む
      const sized = svg.replace("<svg ", `<svg width="${size}" height="${size}" `);
      const src = `data:image/svg+xml;base64,${Buffer.from(sized).toString("base64")}`;
      await page.setContent(`<img src="${src}" alt="">`);
      await page.evaluate(() => document.images[0].decode());
      const png = await page.evaluate(storePng, size);
      await writeFile(path.join(root, output), Buffer.from(png, "base64"));
    } else {
      const rounded = shape === "rounded";
      const radius = rounded ? Math.round(size * 0.2237) : 0;
      await page.setContent(
        `<style>html,body{margin:0;background:transparent}div{width:${size}px;height:${size}px;` +
          `border-radius:${radius}px;overflow:hidden}svg{display:block;width:100%;height:100%}</style>` +
          `<div>${svg}</div>`,
      );
      await page
        .locator("div")
        .screenshot({ path: path.join(root, output), omitBackground: rounded });
    }
    await page.close();
    console.log(`${output}（${size}×${size}）`);
  }
} finally {
  await browser.close();
}

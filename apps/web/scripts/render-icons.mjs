/**
 * アプリとホーム画面のアイコンの PNG を、元の画像（apps/mobile/assets/icon-source.webp）から作り直す（設計判断 169）。
 *   pnpm --filter @sakini/web exec node scripts/render-icons.mjs
 * 元の画像には角丸と外側の黒が描き込まれている。四辺を少し切り落として外側の黒を角丸の型の外に出し、
 * 全面の正方形（角は OS やストアが丸める）にしてから使う。
 * ブラウザのタブのアイコン（src/app/icon.svg）、画面上部の S（src/components/brand-mark.tsx）、アプリの通知のアイコン
 * （apps/mobile/assets/notification-icon.png）は S のマークのままで、ここでは作らない。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(root, "../..");
const mobile = path.join(repo, "apps/mobile");
const SOURCE = path.join(mobile, "assets/icon-source.webp");

/**
 * 元の画像（一辺 1254px）の四辺から切り落とす割合。外側の黒は、隅から対角線に 86px、辺に沿って 320px まで入り込む。
 * 16px 切り落とすと、半径 20%（Google Play の型。iOS は 22.37% で、もっと削る）の角丸の内側に黒が残らなくなる。
 * それに余裕を足して 24px
 */
const CROP = 24 / 1254;
/** 角を丸めて書き出すときの半径（iOS のアイコンと同じ割合） */
const ROUND = 0.2237;
/** Android のアダプティブアイコンは 108dp のうち中央の 72dp が見えるので、絵をそこに収める（文字が丸い型でも切れない） */
const ADAPTIVE = 72 / 108;

// [書き出す PNG, 一辺の画素数, 形]
// square：全面の正方形（角は OS やストアが丸める。アルファなし。App Store のアイコンはアルファを入れられない）。
// store：square と同じ絵を、アルファ付きの 32 ビット PNG で書き出す（Google Play のアイコンの条件。画面の撮影は、
//   不透明な絵だとアルファを落として書き出すので、canvas から書き出す）。
// rounded：角を丸め、外を透明にする。
// adaptive：絵を中央の 72/108 に置き、まわりは絵をぼかして広げる（Android のアダプティブアイコンの前景。不透明）
const TARGETS = [
  ["apps/mobile/assets/icon.png", 1024, "square"],
  ["apps/mobile/assets/android-icon-foreground.png", 1024, "adaptive"],
  ["apps/mobile/assets/splash-icon.png", 1024, "rounded"],
  ["apps/mobile/assets/store-icon.png", 512, "store"],
  ["apps/web/src/app/apple-icon.png", 180, "square"],
  ["apps/web/public/icons/sakini-192.png", 192, "rounded"],
  ["apps/web/public/icons/sakini-512.png", 512, "rounded"],
  ["apps/web/public/icons/sakini-maskable-512.png", 512, "square"],
];

/** 一辺 size px の箱いっぱいに、切り落とした後の絵を置く（切り落とす分だけ大きく描き、はみ出しを箱で隠す） */
function art(src, size, style = "") {
  const full = size / (1 - 2 * CROP);
  const offset = -full * CROP;
  return (
    `<img src="${src}" alt="" style="position:absolute;left:${offset}px;top:${offset}px;` +
    `width:${full}px;height:${full}px;${style}">`
  );
}

function html(src, size, shape) {
  const css =
    `<style>html,body{margin:0;background:transparent}` +
    `.box{position:relative;width:${size}px;height:${size}px;overflow:hidden}` +
    `.inner{position:absolute;overflow:hidden}</style>`;
  if (shape === "adaptive") {
    const inner = size * ADAPTIVE;
    const pad = (size - inner) / 2;
    return (
      css +
      `<div class="box" style="background:#000">` +
      art(src, size, `filter:blur(${size * 0.03}px) brightness(0.55);transform:scale(1.1)`) +
      `<div class="inner" style="left:${pad}px;top:${pad}px;width:${inner}px;height:${inner}px">` +
      `${art(src, inner)}</div></div>`
    );
  }
  const radius = shape === "rounded" ? size * ROUND : 0;
  return css + `<div class="box" style="border-radius:${radius}px">${art(src, size)}</div>`;
}

/** store の PNG を canvas で作り、base64 で返す（ブラウザの中で動く） */
function storePng({ size, crop }) {
  const img = document.images[0];
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  const cut = img.naturalWidth * crop;
  const side = img.naturalWidth - 2 * cut;
  context.drawImage(img, cut, cut, side, side, 0, 0, size, size);
  return canvas.toDataURL("image/png").split(",")[1];
}

const src = `data:image/webp;base64,${(await readFile(SOURCE)).toString("base64")}`;
const browser = await chromium.launch();
try {
  for (const [output, size, shape] of TARGETS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(html(src, size, shape));
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())));
    if (shape === "store") {
      const png = await page.evaluate(storePng, { size, crop: CROP });
      await writeFile(path.join(repo, output), Buffer.from(png, "base64"));
    } else {
      await page
        .locator(".box")
        .screenshot({ path: path.join(repo, output), omitBackground: shape === "rounded" });
    }
    await page.close();
    console.log(`${output}（${size}×${size}、${shape}）`);
  }
} finally {
  await browser.close();
}

/**
 * リンクを LINE や X に貼ったときの紹介画像（1200×630。設計判断 246）を作る。
 * 文字は画面と同じ書体を使うため、動いているサキニの画面を開き、その中身を下の絵に差し替えて撮る。
 *
 *   pnpm --filter @sakini/web build && pnpm --filter @sakini/web start   # 別の端末で
 *   node apps/web/scripts/render-link-images.mjs [http://localhost:3000]
 *
 * public/share の top.jpg（トップなど）・try.jpg（登録の前に試せる見本）・invite.jpg（招待）を書き出す。
 * 絵の中の文を変えたら、作り直してコミットする。宣伝に当たるので、18歳未満は利用できないことを必ず入れる
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2] ?? "http://localhost:3000";
const logo = await readFile(join(root, "src/app/icon.svg"), "utf8");
const legal = await readFile(join(root, "../../packages/shared/src/constants/legal.ts"), "utf8");
const age = /MINIMUM_AGE = (\d+)/.exec(legal)?.[1];
if (!age) throw new Error("利用できる年齢の下限が読めません");
const notice = `${age}歳未満の方はご利用いただけません`;

const spark = `<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"><path d="M10 4q1 6.5 6.5 7.5Q11 12.500 10 19q-1-6.500-6.500-7.500Q9 10.500 10 4Z"/><path d="M18.500 14.500q.4 2.600 2.500 3-2.100.4-2.500 3-.4-2.600-2.500-3 2.100-.4 2.500-3Z"/></svg>`;

const IMAGES = {
  top: {
    pill: "次世代マッチングアプリ",
    title: `出会う前に、<br><b>AIどうし</b>が<br>話しておく。`,
    lead: "会話を読んで、気になったら「いいね」。",
  },
  try: {
    pill: "登録しないで試せる",
    title: `あなたのAIは、<br>どんな<b>話し方</b>？`,
    lead: "7問に答えると、話し方と会話の見本が出ます。",
  },
  invite: {
    pill: "友だちからの招待",
    title: `Sakiniに<br>招待されました`,
    lead: "出会う前に、AIどうしが話しておく。<br>次世代マッチングアプリです。",
  },
};

const page = ({ pill, title, lead }) => `
<style>
  .card { position: fixed; inset: 0; z-index: 9999; overflow: hidden; color: #22292d; letter-spacing: .04em;
    background: radial-gradient(520px 380px at 4% 0%, #b5f0e6 0%, transparent 70%),
      radial-gradient(560px 420px at 62% 104%, #ddd6fb 0%, transparent 70%),
      radial-gradient(520px 400px at 100% 8%, #c5e9fb 0%, transparent 70%), #f4f8f8; }
  .left { position: absolute; left: 72px; top: 52px; width: 600px; }
  .brand { display: flex; align-items: center; gap: 16px; font: 600 50px var(--font-cormorant); letter-spacing: .1em; color: #0a5f5b; }
  .brand svg { width: 58px; height: 58px; }
  .pill { display: inline-block; margin-top: 34px; padding: 9px 26px; border: 2px solid #38b8c4; border-radius: 99px;
    background: #ffffffb0; font-size: 23px; font-weight: 700; color: #0a5f5b; }
  h1 { margin: 20px 0 0; font-size: 64px; line-height: 1.28; font-weight: 700; }
  h1 b { background: linear-gradient(90deg, #0a5f5b, #0b6fa0, #6d4fd1); -webkit-background-clip: text; color: transparent; }
  .lead { margin-top: 20px; font-size: 26px; line-height: 1.6; color: #46525a; }
  .notice { position: absolute; left: 72px; bottom: 34px; font-size: 20px; color: #5f6a70; }
  .talk { position: absolute; right: 64px; top: 72px; width: 440px; padding: 30px 28px 36px; border-radius: 40px;
    background: #fffffff0; border: 3px solid #5fd0c2; box-shadow: 0 24px 60px #0e7c7630; }
  .faces { display: flex; justify-content: space-between; align-items: flex-start; font-size: 18px; font-weight: 700; color: #46525a; }
  .faces > div { text-align: center; }
  .faces i { display: grid; place-items: center; width: 68px; height: 68px; margin: 0 auto 8px; border-radius: 50%; }
  .faces hr { flex: 1; margin: 34px 14px 0; border: 0; height: 3px; background: linear-gradient(90deg, #a78bfa, #38bdf8, #0e7c76); }
  .b { width: fit-content; max-width: 350px; margin-top: 18px; padding: 14px 22px; font-size: 22px; line-height: 1.5; border-radius: 26px; letter-spacing: .02em; }
  .p { background: #fff; border: 2px solid #dde7e6; border-bottom-left-radius: 6px; }
  .m { margin-left: auto; color: #fff; background: linear-gradient(90deg, #0e7c76, #0b7f93); border-bottom-right-radius: 6px; }
</style>
<div class="card">
  <div class="left">
    <div class="brand">${logo}<span>Sakini</span></div>
    <div class="pill">${pill}</div>
    <h1>${title}</h1>
    <div class="lead">${lead}</div>
  </div>
  <div class="notice">${notice}</div>
  <div class="talk">
    <div class="faces">
      <div><i style="background:linear-gradient(135deg,#a78bfa,#5fb8f5)">${spark}</i>お相手のAI</div>
      <hr>
      <div><i style="background:linear-gradient(135deg,#0e7c76,#0b7f93)">${spark}</i>あなたのAI</div>
    </div>
    <div class="b p">休日は、カフェ巡りが<br>好きなんです</div>
    <div class="b m">おすすめのお店、<br>教えてほしいです</div>
    <div class="b p">本が読める、<br>静かなお店があって</div>
  </div>
</div>`;

// 別の場所のブラウザを使うときは、CHROMIUM_PATH で渡す
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const [name, content] of Object.entries(IMAGES)) {
    const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
    await tab.goto(base);
    await tab.evaluate((html) => {
      const holder = document.createElement("div");
      holder.innerHTML = html;
      document.body.append(holder);
    }, page(content));
    await tab.evaluate(() => document.fonts.ready);
    await tab.waitForLoadState("networkidle");
    const path = join(root, `public/share/${name}.jpg`);
    await tab.screenshot({ path, type: "jpeg", quality: 88 });
    console.log(path);
    await tab.close();
  }
} finally {
  await browser.close();
}

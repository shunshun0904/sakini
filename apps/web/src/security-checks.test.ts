import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 自分でできる診断（設計判断 87）：API と管理画面の守りの決まりが崩れていないかを、ソースから確かめる。
 * 新しい API・画面を足したときに落ちたら、決まりに合わせて直すか、ここに理由を書いて足す
 */
const APP = fileURLToPath(new URL("./app", import.meta.url));

function filesUnder(dir: string, name: (file: string) => boolean): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return filesUnder(full, name);
    return name(entry) ? [full] : [];
  });
}

const rel = (file: string) => path.relative(APP, file).split(path.sep).join("/");
const routes = filesUnder(path.join(APP, "api"), (f) => f === "route.ts");

/** ログインなしで呼べる API（理由つき） */
const PUBLIC_ROUTES: Record<string, string> = {
  "api/billing/webhook/route.ts": "Stripe の署名で確かめる",
  "api/contact/route.ts": "お問い合わせ（ログイン前も送れる。IP で回数を制限）",
  "api/health/route.ts": "死活監視",
  "api/health/live/route.ts": "ロードバランサーの見張り",
};

/** withErrorHandling で包まない API（理由つき） */
const UNWRAPPED_ROUTES: Record<string, string> = {
  "api/billing/webhook/route.ts": "Stripe に、受け取れたかを状態の番号だけで返す",
  "api/health/route.ts": "死活監視（決まった形で返す）",
  "api/health/live/route.ts": "ロードバランサーの見張り",
};

describe("API の守り（設計判断 87）", () => {
  it("API が見つかる", () => {
    expect(routes.length).toBeGreaterThan(20);
  });

  it.each(routes.map((file) => [rel(file), file]))("%s", (name, file) => {
    const source = readFileSync(file, "utf8");
    if (!(name in UNWRAPPED_ROUTES)) {
      // 想定外のエラーを決まった形にし、ログと Sentry で伏せて残す
      expect(source).toMatch(/withErrorHandling\(/);
    }
    if (name.startsWith("api/admin/")) {
      // 管理の API は、運営者（二要素認証済み）だけ
      expect(source).toMatch(/requireOperator\(/);
    } else if (!(name in PUBLIC_ROUTES)) {
      expect(source).toMatch(/requireRequestAuth\(|requireOperator\(/);
    }
    if (/createSupabaseAdminClient\(/.test(source) && !(name in PUBLIC_ROUTES)) {
      // service role を使う前に、利用者の認証と権限を確かめる（CLAUDE.md）
      const guard = source.search(/requireRequestAuth\(|requireOperator\(/);
      const admin = source.search(/createSupabaseAdminClient\(\)/);
      expect(guard).toBeGreaterThanOrEqual(0);
      expect(guard).toBeLessThan(admin);
    }
  });
});

describe("管理画面の守り（設計判断 87）", () => {
  const pages = filesUnder(path.join(APP, "(site)", "admin"), (f) => f === "page.tsx");

  it.each(pages.map((file) => [rel(file), file]))("%s", (_name, file) => {
    // 運営者（二要素認証済み）でなければ 404 にする
    expect(readFileSync(file, "utf8")).toMatch(/requireOperatorPage\(\)/);
  });
});

describe("フォームの送り方（設計判断 115）", () => {
  // 画面の読み込み（JavaScript）が終わる前に送られると、ブラウザはフォームをそのまま GET で送り、
  // 入力した中身（メールアドレス・コード・メッセージなど）が URL に出て、記録や履歴に残る。
  // JavaScript で送るフォームにも method="post" を付ける
  const forms = filesUnder(APP, (f) => f.endsWith(".tsx")).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/<form\b(?:=>|[^>])*>/g)].map(
      (match, index) => [`${rel(file)} の ${index + 1} つ目`, match[0]] as const,
    ),
  );

  it("フォームが見つかる", () => {
    expect(forms.length).toBeGreaterThan(0);
  });

  it.each(forms)("%s", (_name, tag) => {
    expect(tag).toMatch(/\bmethod="post"/);
  });
});

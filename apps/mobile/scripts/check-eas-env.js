/**
 * EAS の環境（production）に、アプリに要る値が入っているかを確かめる（設計判断 200）。
 * GitHub Actions（eas-update.yml・eas-build.yml）で、更新やビルドの前に次の形で動かす：
 *
 *   eas env:exec production 'node scripts/check-eas-env.js' --non-interactive
 *   eas env:exec production 'node scripts/check-eas-env.js --build' --non-interactive   ビルドに要る値も
 *
 * eas env:exec は、EAS の値のうち見える範囲が「Plain text」か「Sensitive」のものを環境変数に入れて動かす。
 * アプリの更新（eas update）が読むのも同じ範囲だけなので、「Secret」にした値は足りないと見なす。
 * 値そのものは表示しない。
 */

/** アプリが読む公開の値（src/lib/env.ts と同じ。更新が届くと、出した時の値に替わる） */
const HTTPS_URL_NAMES = ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_WEB_URL"];
const TEXT_NAMES = ["EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];

/** Android のパッケージ名（例：jp.example.sakini） */
const ANDROID_PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** 足りない値・形の違う値（なければ空） */
function findProblems(env, { build = false } = {}) {
  const value = (name) => env[name]?.trim() ?? "";
  const problems = [];
  for (const name of HTTPS_URL_NAMES) {
    if (!value(name)) problems.push(`${name} がありません`);
    else if (!isHttpsUrl(value(name))) problems.push(`${name} は https の URL にしてください`);
  }
  for (const name of TEXT_NAMES) {
    if (!value(name)) problems.push(`${name} がありません`);
  }
  if (build) {
    const name = "SAKINI_ANDROID_PACKAGE";
    if (!value(name)) problems.push(`${name} がありません`);
    else if (!ANDROID_PACKAGE.test(value(name))) {
      problems.push(`${name} は jp.example.sakini のような形にしてください`);
    }
  }
  return problems;
}

function main(args, env) {
  const problems = findProblems(env, { build: args.includes("--build") });
  if (problems.length > 0) {
    console.error(
      "EAS の環境（production）に、アプリに要る値が足りません。見える範囲を「Plain text」か「Sensitive」にして入れてください（docs/deployment.md）。",
    );
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  }
  console.log("EAS の環境（production）に、アプリに要る値がそろっています。");
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2), process.env);
}

module.exports = { findProblems };

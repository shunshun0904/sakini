/**
 * アプリのネイティブの部分の見張り（設計判断 200）。
 *
 * アプリの更新（EAS Update）は、同じ version のビルドにだけ届く（app.json の runtimeVersion が appVersion）。
 * ネイティブの部分（ネイティブのモジュールとその版・app.json のネイティブの設定・アイコンなど）を変えたのに version を
 * 上げないと、古いビルドに合わない JavaScript が届き、アプリが落ちる。そこで、ネイティブの部分の指紋
 * （@expo/fingerprint）を native-fingerprint.json に残し、CI で今の指紋と比べる。
 *
 *   pnpm --filter @sakini/mobile native:check    記録と違えば止める（CI）
 *   pnpm --filter @sakini/mobile native:record   app.json の version を上げてから、記録を書き直す
 *
 * 指紋は、EAS の環境変数で入る値（app.config.ts が使うパッケージ名・Firebase の設定ファイルなど）と .env を外して求める
 * （コードの変更だけを見る。手元と CI で同じ値になる）。それらの値を EAS で変えたときは、アプリを作り直すだけでよい
 * （JavaScript は、Firebase が始まっているかを動いているときに確かめる）
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const RECORD_PATH = path.join(PROJECT_ROOT, "native-fingerprint.json");
const APP_JSON_PATH = path.join(PROJECT_ROOT, "app.json");
const PLATFORMS = ["android", "ios"];

/**
 * ビルドの時に EAS の環境変数で入り、app.config.ts がネイティブの設定に使う値（指紋からは外す）。
 * EAS_BUILD は EAS Build の中だけで入る印（app.config.ts が、プロジェクト ID がないビルドを止めるのに使う）
 */
const BUILD_ENV_NAMES = [
  "EAS_BUILD",
  "EAS_PROJECT_ID",
  "SAKINI_ANDROID_PACKAGE",
  "SAKINI_IOS_BUNDLE_ID",
  "EXPO_PUBLIC_WEB_URL",
  "GOOGLE_SERVICES_JSON",
];

/** "1.2.3" どうしを比べる（a が新しければ正、同じなら 0、古ければ負） */
function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 指紋が変わった端末の種類 */
function changedPlatforms(record, current) {
  return PLATFORMS.filter((platform) => record[platform]?.hash !== current[platform].hash);
}

/**
 * 記録と今を比べる（CI）。
 * 指紋と version の両方が記録と同じときだけ通す（version を上げたら、指紋が同じでも記録を書き直す）
 */
function judge(record, current) {
  if (!record) return { ok: false, reason: "missing" };
  const changed = changedPlatforms(record, current);
  if (changed.length > 0 && record.version === current.version) {
    return { ok: false, reason: "native-changed", changed };
  }
  if (changed.length > 0 || record.version !== current.version) {
    return { ok: false, reason: "record-stale", changed };
  }
  return { ok: true };
}

/**
 * 記録を書き直してよいか。version を下げない。ネイティブの部分が変わったときは、version を上げてから
 * （同じ version のままだと、前のビルドにも更新が届いてしまう）
 */
function checkRecordable(record, current) {
  if (!record) return { ok: true };
  const order = compareVersions(current.version, record.version);
  if (order < 0) return { ok: false, reason: "version-lowered" };
  if (changedPlatforms(record, current).length > 0 && order === 0) {
    return { ok: false, reason: "version-not-raised" };
  }
  return { ok: true };
}

/** 記録から変わったもの（ネイティブのモジュールの版・設定・アイコンなど）を、人が読める行にする */
function describeChanges(record, current) {
  if (!record) return [];
  const lines = [];
  for (const platform of changedPlatforms(record, current)) {
    const before = record[platform]?.sources ?? {};
    const after = current[platform].sources;
    const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const id of ids) {
      if (!(id in before)) lines.push(`${platform}：増えた ${id}`);
      else if (!(id in after)) lines.push(`${platform}：なくなった ${id}`);
      else if (before[id] !== after[id]) lines.push(`${platform}：変わった ${id}`);
    }
  }
  return lines;
}

const MESSAGES = {
  missing:
    "記録（native-fingerprint.json）がありません。pnpm --filter @sakini/mobile native:record で作ってください。",
  "native-changed":
    "ネイティブの部分が変わりました。app.json の version を上げ、pnpm --filter @sakini/mobile native:record で記録を書き直し、" +
    "アプリを作り直してください（version を上げないと、前のビルドに合わない更新が届きます。docs/deployment.md）。",
  "record-stale":
    "app.json の version が記録と違います。pnpm --filter @sakini/mobile native:record で記録を書き直してください。",
  "version-lowered":
    "app.json の version を、記録より古くはできません（前のビルドに合わない更新が届きます）。",
  "version-not-raised":
    "ネイティブの部分が変わりました。先に app.json の version を上げてください（同じ version のままだと、前のビルドにも更新が届きます）。",
};

/** @expo/fingerprint は、expo が使うもの（同じ版）を読む */
function loadFingerprint() {
  const expoDir = path.dirname(require.resolve("expo/package.json", { paths: [PROJECT_ROOT] }));
  return require(require.resolve("@expo/fingerprint", { paths: [expoDir] }));
}

/**
 * app.json の plugins の設定にある手元のファイル（通知のアイコンなど）。指紋の既定は、アイコンと起動画面の画像の
 * 中身しか見ないので、足す（パスの文字は設定の一部として見ている）
 */
function pluginFiles(expo) {
  const files = new Set();
  const visit = (value) => {
    if (typeof value === "string") {
      if (value.startsWith("./")) files.add(path.posix.normalize(value));
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(visit);
    }
  };
  for (const plugin of expo.plugins ?? []) {
    if (Array.isArray(plugin)) visit(plugin[1]);
  }
  return [...files].filter((file) => fs.existsSync(path.join(PROJECT_ROOT, file))).sort();
}

function sourceId(source) {
  if (source.type === "package") return `${source.name}@${source.version}`;
  return source.type === "contents" ? source.id : source.filePath;
}

/** 今のネイティブの部分の指紋（端末の種類ごと） */
async function computeFingerprints(expo) {
  for (const name of BUILD_ENV_NAMES) delete process.env[name];
  process.env.EXPO_NO_DOTENV = "1";
  const fingerprint = loadFingerprint();
  const skip = fingerprint.SourceSkips;
  // 既定（balanced）に、package.json の scripts・app.json の extra・.gitignore を足す（ネイティブに関わらない）。
  // ネイティブのモジュールは版で見る（既定。pnpm の置き場所によらない）
  const sourceSkips =
    skip.PackageJsonAndroidAndIosScriptsIfNotContainRun |
    skip.ExpoConfigVersions |
    skip.ExpoConfigRuntimeVersionIfString |
    skip.EasJson |
    skip.Easignore |
    skip.AutolinkingConfigPaths |
    skip.PackageJsonScriptsAll |
    skip.ExpoConfigExtraSection |
    skip.GitIgnore;
  const extraSources = pluginFiles(expo).map((filePath) => ({
    type: "file",
    filePath,
    reasons: ["appJsonPluginFile"],
  }));
  const result = {};
  for (const platform of PLATFORMS) {
    const { hash, sources } = await fingerprint.createFingerprintAsync(PROJECT_ROOT, {
      platforms: [platform],
      ignorePaths: ["android/**/*", "ios/**/*"],
      sourceSkips,
      extraSources,
      silent: true,
    });
    const entries = sources
      .filter((source) => source.hash != null)
      .map((source) => [sourceId(source), source.hash])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    result[platform] = { hash, sources: Object.fromEntries(entries) };
  }
  return result;
}

function readAppJson() {
  const { expo } = JSON.parse(fs.readFileSync(APP_JSON_PATH, "utf8"));
  if (expo?.runtimeVersion?.policy !== "appVersion") {
    throw new Error(
      'app.json の runtimeVersion が { "policy": "appVersion" } ではありません（この見張りは version で更新を分ける前提。設計判断 200）',
    );
  }
  return expo;
}

function readRecord() {
  return fs.existsSync(RECORD_PATH) ? JSON.parse(fs.readFileSync(RECORD_PATH, "utf8")) : null;
}

async function main(args) {
  const write = args.includes("--write");
  const expo = readAppJson();
  const current = { version: expo.version, ...(await computeFingerprints(expo)) };
  const record = readRecord();
  const result = write ? checkRecordable(record, current) : judge(record, current);
  if (!result.ok) {
    console.error(MESSAGES[result.reason]);
    for (const line of describeChanges(record, current)) console.error(`  ${line}`);
    return 1;
  }
  if (write) {
    fs.writeFileSync(RECORD_PATH, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`記録を書き直しました（version ${current.version}）。`);
    for (const line of describeChanges(record, current)) console.log(`  ${line}`);
  } else {
    console.log(`ネイティブの部分は記録と同じです（version ${current.version}）。`);
  }
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}

module.exports = { checkRecordable, compareVersions, describeChanges, judge, pluginFiles };

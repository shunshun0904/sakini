// 検査の結果（JSON）を、理由があって受け入れた指摘の一覧と比べる（scripts/security/run.sh の iac・zap）。
//
//   node scripts/security/summary.mjs checkov <checkov の JSON>   （一覧は checkov-accepted.txt）
//   node scripts/security/summary.mjs zap <ZAP の JSON>           （一覧は zap-accepted.txt）
//
// 一覧にない指摘があれば 1 で終わる。一覧にあって当たらなかった行も知らせる
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [kind, report] = process.argv.slice(2);
if (!["checkov", "zap"].includes(kind) || !report) {
  console.error("使い方：summary.mjs checkov|zap <結果の JSON>");
  process.exit(2);
}

/** 一覧の行（# から後ろは理由）を、空白で区切った値にする */
function acceptedLines(name) {
  return readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), "utf8")
    .split("\n")
    .map((line) => line.replace(/\s#.*/, "").trim())
    .filter((line) => line && !line.startsWith("#"));
}

function finish(fresh, stale, note) {
  for (const line of stale) console.log(`${note}：${line}`);
  process.exit(fresh.length ? 1 : 0);
}

const data = JSON.parse(readFileSync(report, "utf8"));

if (kind === "checkov") {
  // 書き方：<検査の番号> <リソース（* はどれでも）>
  const accepted = acceptedLines("checkov-accepted.txt").map((line) => {
    const [id, resource = "*"] = line.split(/\s+/);
    return {
      line,
      covers: (f) => f.check_id === id && (resource === "*" || resource === f.resource),
    };
  });
  const runs = Array.isArray(data) ? data : [data];
  const failed = runs.flatMap((run) => run.results?.failed_checks ?? []);
  const passed = runs.reduce((sum, run) => sum + (run.summary?.passed ?? 0), 0);
  const version = runs.find((run) => run.summary)?.summary.checkov_version ?? "";
  const fresh = failed.filter((f) => !accepted.some((a) => a.covers(f)));
  console.log(
    `checkov ${version}：通った ${passed}件、指摘 ${failed.length}件（受け入れ済み ${failed.length - fresh.length}件）`,
  );
  for (const f of fresh) {
    console.log(
      `NG ${f.check_id} ${f.resource}（${f.file_path}:${f.file_line_range?.[0] ?? ""}）${f.check_name}`,
    );
  }
  const stale = accepted.filter((a) => !failed.some((f) => a.covers(f))).map((a) => a.line);
  finish(fresh, stale, "もう出ない（checkov-accepted.txt から消してよい）");
} else {
  // 書き方：<決まりの番号（* はどれでも）> <URL の正規表現（* はどれでも）> [警告の名前]
  const accepted = acceptedLines("zap-accepted.txt").map((line) => {
    const [plugin, url, ...name] = line.split(/\s+/);
    const pattern = url === "*" ? null : new RegExp(url);
    const alert = name.join(" ");
    return {
      line,
      covers: (a, uri) =>
        (plugin === "*" || plugin === a.pluginid) &&
        (!alert || alert === a.alert) &&
        (!pattern || pattern.test(uri)),
    };
  });
  // 知らせ（Informational）は参考に出すだけ。低い（Low）より上は、一覧になければ NG
  const findings = (data.site ?? []).flatMap((site) =>
    site.alerts.flatMap((a) =>
      a.instances.map((i) => ({ a, uri: i.uri, risk: Number(a.riskcode) })),
    ),
  );
  const fresh = findings.filter((f) => f.risk >= 1 && !accepted.some((x) => x.covers(f.a, f.uri)));
  const notes = findings.filter((f) => f.risk === 0 && !accepted.some((x) => x.covers(f.a, f.uri)));
  console.log(
    `ZAP ${data["@version"] ?? ""}：警告 ${findings.filter((f) => f.risk >= 1).length}件（受け入れ済みを除くと ${fresh.length}件）`,
  );
  const show = (label, list) => {
    const grouped = new Map();
    for (const f of list) {
      const key = `${f.a.pluginid} ${f.a.alert}（${f.a.riskdesc}）`;
      grouped.set(key, [...(grouped.get(key) ?? []), f.uri]);
    }
    for (const [key, uris] of grouped) {
      console.log(`${label} ${key}：${[...new Set(uris)].slice(0, 5).join(" ")}`);
    }
  };
  show("NG", fresh);
  show("参考", notes);
  const stale = accepted
    .filter((x) => !findings.some((f) => x.covers(f.a, f.uri)))
    .map((x) => x.line);
  // ZAP は検査の種類（baseline・full）で当たる URL が変わるので、消してよいとは言わない
  finish(fresh, stale, "この回は当たらなかった（zap-accepted.txt）");
}
